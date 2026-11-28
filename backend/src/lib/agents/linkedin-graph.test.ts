import { EditorialOptionsSchema, copiedPassage, editorialDirection } from "./editorial.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { completeDraft, createLinkedInPipeline } from "./linkedin-graph.js";
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { invokeStructured } from "../llm.js";
import { getTejasDraftReadiness } from "./draft-readiness.js";
import { parseResearch } from "./web-research.js";

test("web research requires a completed search and actual HTTPS citations",()=>{
  assert.throws(()=>parseResearch({status:"completed",output:[{type:"message",content:[{type:"output_text",text:"An uncited assertion"}]}]}));
  const result=parseResearch({status:"completed",output:[{type:"web_search_call"},{type:"message",content:[{type:"output_text",text:"A cited research memo",annotations:[{type:"url_citation",url:"https://example.com/report",title:"Report"}]}]}]});
  assert.equal(result.sources[0].url,"https://example.com/report");
  assert.throws(()=>parseResearch({status:"incomplete",output:[]}));
});

test("saved drafts include a separately generated hook exactly once", () => {
  const body = "I would start with a practical recovery exercise and write down who makes each decision.";
  const full = completeDraft({ variation: "A", hook: "What would you restore first?", text: body });
  assert.equal(full.text, `What would you restore first?\n\n${body}`);
  assert.deepEqual(completeDraft(full), full);
  assert.throws(() => completeDraft({ variation: "A", hook: "A separate hook", text: "x".repeat(4000) }));
});

for (const {variations, alwaysFail, textMode} of [{variations:1,alwaysFail:false,textMode:false},{variations:3,alwaysFail:false,textMode:false},{variations:3,alwaysFail:true,textMode:false},{variations:1,alwaysFail:false,textMode:true}] as const) test(`graph: ${variations} draft(s), bounded retries, persistent failure=${alwaysFail}, text retrieval=${textMode}`, async () => {
  const originalMode=process.env.LINKEDIN_RETRIEVAL_MODE;
  process.env.LINKEDIN_RETRIEVAL_MODE=textMode ? "text" : "vector";
  try {
  const sourceId=randomUUID();
  const sourceText="An operator recommends validating recovery ownership during practical exercises.";
  let saved: Array<Record<string,unknown>>=[];
  const checkpoints=new Map<string,unknown>();
  const pool={query:async (sql:string,params:unknown[]=[]) => {
    if (sql.includes("SELECT result FROM linkedin_draft_checkpoints")) return {rows:checkpoints.has(String(params[1])) ? [{result:checkpoints.get(String(params[1]))}] : []};
    if (sql.includes("INSERT INTO linkedin_draft_checkpoints")) { checkpoints.set(String(params[1]),JSON.parse(String(params[3])));return {rows:[]}; }
    if (sql.includes("INSERT INTO generated_drafts")) { saved=JSON.parse(String(params[0])); return {rows:[],rowCount:3}; }
    if (sql.includes("SELECT urn, url, author_name")) return {rows:[{urn:"urn:li:activity:source",url:"https://www.linkedin.com/posts/source",author_name:"An operator",raw_text:sourceText,likes:2,comments:0,reposts:0,engagement_velocity:1}]};
    if (sql.includes("SELECT id::text, source_file")) return {rows:[{id:sourceId,source_file:"reference/1",claim_type:"external_source",content:sourceText,metadata:{verified:true,source_url:"https://www.linkedin.com/posts/source"}}]};
    if (sql.includes("SELECT raw_text,urn")) return {rows:[{urn:"urn:tejas:1",raw_text:"I watched an exercise reveal an overlooked handoff. I would start with the people."}]};
    if (sql.includes("SELECT content FROM")) return {rows:[{content:"Calm, practical, reflective voice."}]};
    return {rows:[],rowCount:0};
  }} as unknown as Pool;
  const requested:string[][]=[];
  const reviewed:string[][]=[];
  const structured=(async (input: Parameters<typeof invokeStructured>[0]) => {
    const data=JSON.parse(input.messages.find(([role])=>role==="human")![1]);
    let value:unknown;
    if (input.agentName==="EditorialPlanner") value={audience:"CISO",purpose:"Teach",central_message:"Validate recovery ownership",reader_takeaway:"Test decisions",angle_rationale:"Operating lesson",company_mention:"avoid",founder_angle:{angle_id:"A8",why_it_fits:"The prompt asks for a useful editorial standard."},hook_formula_choices:[{formula_id:"F10",why_it_fits:"A grounded challenge to an assumption."},{formula_id:"F15",why_it_fits:"A clear technical idea can become reusable."}]};
    else if (input.agentName==="TrendSynthesizerAgent") value={core_tension:"Recovery ownership",target_persona:"CISO",contrarian_angle:"Test decisions",source_urns:["urn:li:activity:source"],source_urls:["https://www.linkedin.com/posts/source"]};
    else if (input.agentName==="EvidenceGrounderAgent") value={facts:[{source_id:sourceId,claim:sourceText,supporting_quote:sourceText,label:"VERIFIED_EXTERNAL"}]};
    else if (input.agentName==="TejasVoiceAgent") {
      assert.equal(data.selected_saved_posts, undefined, "Raw reference posts must not become the writer template.");
      assert.ok(data.founder_examples.some((text:string)=>text.includes("I watched an exercise")),"Tejas's posts should teach style without becoming factual evidence.");
      assert.ok(data.voice_rules.includes("Calm, practical, reflective voice."),"Imported voice rules must reach the writer.");
      assert.equal(data.editorial_brief.central_message, "Validate recovery ownership");
      if (data.selected_formula) assert.ok(["F10","F15"].includes(data.selected_formula.id));
      requested.push(data.requested_variations);
      value={drafts:data.requested_variations.map((variation:string) => ({variation,text:`A distinct ${variation} perspective on recovery\n\nConsider testing decision ownership before your next recovery exercise.${variation==="B" && (alwaysFail || requested.length===1) ? " An unsupported factual assertion." : ""}\n\nWhat would your team want to verify first?`}))};
    } else if (input.agentName==="ComplianceAuditorAgent") {
      reviewed.push(data.drafts.map((draft:{variation:string}) => draft.variation));
      assert.ok(!data.previous_posts.some((text:string)=>text.includes("A distinct C perspective")),"Sibling variations must not be treated as historical repetition.");
      value={audits:data.drafts.map((draft:{variation:string;text:string}) => ({variation:draft.variation,editorial_review:Object.fromEntries(["argument","reader_gain","development","precision","flow","natural_voice","audience_fit"].map((key)=>[key,{passed:true,rationale:"Specific operating guidance appropriate to the requested reader.",line:""}])),segments:[{text:draft.text,kind:draft.variation==="B" && (alwaysFail || reviewed.length===1) ? "mixed" : "recommendation",citations:[],supported:false,reason:"Remove the unsupported assertion."}],repetition_match:null,tone_violations:[],instruction_violations:[]}))};
    } else throw new Error(input.agentName);
    return input.schema.parse(value);
  }) as typeof invokeStructured;
  const graph=createLinkedInPipeline(pool,{invokeStructured:structured,embedTexts:async(texts)=>{
    assert.equal(textMode,false,"Text retrieval must never call the embedding provider.");
    return texts.map(()=>Array(1536).fill(0.1));
  }});
  const request={runId:randomUUID(),ownerOid:"test-owner",trigger:"draft" as const,sourceUrn:"",userPrompt:"Write practical advice.",editorialOptions:EditorialOptionsSchema.parse({variations})};
  const result=await graph.invoke(request);
  assert.deepEqual(requested,variations===3 ? (alwaysFail ? [["A","B","C"],["B"],["B"]] : [["A","B","C"],["B"]]) : [["A"]]);
  assert.deepEqual(reviewed,variations===3 ? (alwaysFail ? [["A","B","C"],["B"],["B"]] : [["A","B","C"],["B"]]) : [["A"]]);
  assert.equal(result.retryCount,variations===3 ? (alwaysFail ? 2 : 1) : 0);
  assert.equal(result.auditPassed,!alwaysFail);
  assert.equal(saved.length,variations);
  assert.ok(saved.every((row)=>row.status===(alwaysFail && row.variation_index===2 ? "flagged_warning" : "pending_review")));
  assert.equal((saved[0].audit_details as {evidenceScore:number|null}).evidenceScore,null);
  await graph.invoke(request);
  assert.equal(requested.length,variations===3 ? (alwaysFail ? 3 : 2) : 1,"Resuming a run must reuse completed paid writing steps.");
  assert.equal(reviewed.length,variations===3 ? (alwaysFail ? 3 : 2) : 1,"Resuming a run must reuse completed audit steps.");
  } finally {
    if (originalMode === undefined) delete process.env.LINKEDIN_RETRIEVAL_MODE;
    else process.env.LINKEDIN_RETRIEVAL_MODE=originalMode;
  }
});

test("editorial settings are strict and phrase overlap is checked independently of the LLM", () => {
  assert.equal(EditorialOptionsSchema.parse({}).variations,1);
  assert.equal(EditorialOptionsSchema.parse({}).engagementGoal,"auto");
  assert.equal(EditorialOptionsSchema.parse({engagementGoal:"saves"}).engagementGoal,"saves");
  assert.throws(() => EditorialOptionsSchema.parse({ variations: 2 }));
  assert.throws(() => EditorialOptionsSchema.parse({ postType: "unsupported" }));
  const passage="Recovery plans need people who can make difficult decisions when critical services become unavailable";
  assert.ok(copiedPassage(passage.toUpperCase(),[passage]));
  assert.equal(copiedPassage("I would test who can authorize restoration during the exercise.",[passage]),null);
  assert.match(editorialDirection("Explain recovery.",EditorialOptionsSchema.parse({length:"short",companyMention:"avoid"})),/300.?500 characters/);
  assert.match(editorialDirection("Explain recovery.",EditorialOptionsSchema.parse({})),/900.?1,300 characters/);
});

test("Studio prepares formula choices once, pauses, then resumes with one selected formula and one post", async () => {
  const originalMode=process.env.LINKEDIN_RETRIEVAL_MODE;
  process.env.LINKEDIN_RETRIEVAL_MODE="text";
  try {
    const runId=randomUUID(), ownerOid="studio-owner", sourceId=randomUUID();
    const post={urn:"urn:li:activity:saved",authorName:"A tracked CISO",rawText:"A public post about testing business recovery decisions with service owners.",url:"https://www.linkedin.com/posts/saved"};
    const checkpoints=new Map<string,unknown>();
    let saved:unknown[]=[];
    const pool={query:async (sql:string,params:unknown[]=[])=>{
      if(sql.includes("SELECT result FROM linkedin_draft_checkpoints")) return {rows:checkpoints.has(String(params[1]))?[{result:checkpoints.get(String(params[1]))}]:[]};
      if(sql.includes("INSERT INTO linkedin_draft_checkpoints")){checkpoints.set(String(params[1]),JSON.parse(String(params[3])));return {rows:[]};}
      if(sql.includes("INSERT INTO generated_drafts")){saved=JSON.parse(String(params[0]));return {rows:[],rowCount:saved.length};}
      if(sql.includes("SELECT urn, url, author_name")) return {rows:[{...post,author_name:post.authorName,raw_text:post.rawText,likes:10,comments:2,reposts:1,engagement_velocity:1}].map(({urn,url,author_name,raw_text,likes,comments,reposts,engagement_velocity})=>({urn,url,author_name,raw_text,likes,comments,reposts,engagement_velocity}))};
      if(sql.includes("SELECT id::text, source_file")) return {rows:[{id:sourceId,source_file:"approved-claim/1",claim_type:"approved_claim",content:"MeshDefend supports organizations with cyber recovery planning and validation.",metadata:{verified:true}}]};
      if(sql.includes("SELECT raw_text,urn")) return {rows:[{urn:"urn:tejas:sample",raw_text:"A Tejas founder post with a direct hook and a practical recovery takeaway."}]};
      if(sql.includes("SELECT content FROM tejas_knowledge_base")) return {rows:[{content:"Use direct, practical language. Avoid unsupported first-person claims."}]};
      return {rows:[],rowCount:0};
    }} as unknown as Pool;
    const agents:string[]=[];
    const structured=(async(input:Parameters<typeof invokeStructured>[0])=>{
      agents.push(input.agentName);
      const human=JSON.parse(input.messages.find(([role])=>role==="human")![1]);
      let value:unknown;
      if(input.agentName==="EditorialPlanner") value={audience:"CISO",purpose:"Explain a resilience decision",central_message:"Recovery needs tested ownership",reader_takeaway:"Test who decides and what proof is required",angle_rationale:"A useful operating question",company_mention:"avoid",founder_angle:null,hook_formula_choices:[{formula_id:"F10",why_it_fits:"A grounded challenge to an assumption."},{formula_id:"F15",why_it_fits:"The operating concept can become a concise reference."}]};
      else if(input.agentName==="TrendSynthesizerAgent") value={core_tension:"A plan can be documented without decision ownership being tested.",target_persona:"CISO",contrarian_angle:"Test a decision, not just a document.",source_urns:[post.urn],source_urls:[post.url]};
      else if(input.agentName==="EvidenceGrounderAgent") value={facts:[{source_id:sourceId,claim:"MeshDefend supports recovery planning",supporting_quote:"MeshDefend supports organizations with cyber recovery planning and validation.",label:"VERIFIED_INTERNAL",source_url:""}]};
      else if(input.agentName==="TejasVoiceAgent") { assert.equal(human.selected_formula.id,"F10"); value={drafts:[{variation:"A",text:"A documented recovery plan still leaves one decision untested.\n\nName who can authorize restoration, then exercise that handoff with the service owners.\n\nWho would need to prove that handoff works?"}]}; }
      else if(input.agentName==="ComplianceAuditorAgent") value={audits:human.drafts.map((draft:{variation:string;text:string})=>({variation:draft.variation,editorial_review:Object.fromEntries(["argument","reader_gain","development","precision","flow","natural_voice","audience_fit"].map((key)=>[key,{passed:true,rationale:"Clear, useful, specific guidance.",line:""}])),segments:[{text:draft.text,kind:"recommendation",citations:[],supported:false,reason:""}],repetition_match:null,tone_violations:[],instruction_violations:[]}))};
      else throw new Error(input.agentName);
      return input.schema.parse(value);
    }) as typeof invokeStructured;
    const graph=createLinkedInPipeline(pool,{invokeStructured:structured,embedTexts:async()=>{throw new Error("Text retrieval must not embed.");}});
    const initial={runId,ownerOid,trigger:"draft" as const,sourceUrn:"",selectedSavedPosts:[post],userPrompt:"Write a practical resilience post.",editorialOptions:EditorialOptionsSchema.parse({webResearch:false,variations:1}),formulaSelectionRequired:true};
    const prepared=await graph.invoke(initial);
    assert.deepEqual(prepared.editorialBrief?.hook_formula_choices.map(({formula_id})=>formula_id),["F10","F15"]);
    assert.equal(agents.includes("EvidenceGrounderAgent"),false,"Evidence and writing must wait until the formula is chosen.");
    const firstPlannerCalls=agents.filter((agent)=>agent==="EditorialPlanner").length;
    const complete=await graph.invoke({...initial,selectedHookFormulaId:"F10"});
    assert.equal(agents.filter((agent)=>agent==="EditorialPlanner").length,firstPlannerCalls,"Resume must reuse the completed planning checkpoint.");
    assert.equal(complete.drafts.length,1,"Studio should produce only one post.");
    assert.equal(saved.length,1);
  } finally {
    if(originalMode===undefined) delete process.env.LINKEDIN_RETRIEVAL_MODE;
    else process.env.LINKEDIN_RETRIEVAL_MODE=originalMode;
  }
});
