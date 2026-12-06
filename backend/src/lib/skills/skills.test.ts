import test from "node:test";
import assert from "node:assert/strict";
import type {Pool} from "pg";
import { skillCatalog } from "./catalog.js";
import { resourcePaths,readResource,loadSkillSources } from "./sources.js";
import {runBridge,validateIntegration} from "./bridge.js";
import {saveMemory,privateStoryEvidence,relevantKnowledge} from "./memory.js";
import {storedPost} from "./stored-post.js";
import {enqueueSkillTurn,generateTurn,toolResultMessage} from "./runtime.js";
import { parseGroqJsonObjectPayload } from "../llm.js";
import type {PgBoss} from "pg-boss";

test("every workspace loads its original upstream skill and private voice/story documents",async()=>{
  const queried:unknown[][]=[];
  const pool={query:async(_sql:string,args:unknown[])=>{queried.push(args);return {rows:args[1]==="references/story-bank.md"?[{content:"Owner-approved story"}]:[]};}} as unknown as Pool;
  assert.equal(skillCatalog.length,12);
  for(const [id] of skillCatalog){const sources=await loadSkillSources(pool,"owner-a",id);assert.ok(sources.find(source=>source.path===`skills/${id}/SKILL.md`)?.content.includes(`name: ${id}`));assert.equal(sources.find(source=>source.path.endsWith("story-bank.md"))?.content,"Owner-approved story");}
  assert.ok(queried.every(args=>args[0]==="owner-a"));
  await assert.rejects(readResource(pool,"owner-a","../../.env"));
  await assert.rejects(readResource(pool,"owner-a","lib/_env.py"));
  assert.ok((await resourcePaths()).includes("skills/linkedin-humanizer/sub-skills/emoji-detector.md"));
});

test("original Python bridge parses URLs and cannot execute arbitrary functions",async()=>{
  const result=await runBridge("parse_linkedin_url",{url:"https://www.linkedin.com/feed/update/urn:li:activity:1234567890123456789/"});
  assert.ok(JSON.stringify(result).includes("1234567890123456789"));
  await assert.rejects(runBridge("eval",{code:"print('unsafe')"}));
});

test("integration validation blocks shell access, local URLs, unbounded reads and unapproved publishing",()=>{
  assert.throws(()=>validateIntegration("exec",{}));
  assert.throws(()=>validateIntegration("fetch_post",{post_url:"http://localhost:4100"}));
  assert.throws(()=>validateIntegration("fetch_post",{post_url:"https://127.0.0.1/"}));
  assert.throws(()=>validateIntegration("fetch_post_comments",{max_items:1000}));
  assert.throws(()=>validateIntegration("illustrate",{path:"C:/private"}));
  const previous=process.env.LINKEDIN_SKILLS_ALLOW_PUBLISH;
  process.env.LINKEDIN_SKILLS_ALLOW_PUBLISH="false";
  try {assert.throws(()=>validateIntegration("publish",{draft_text:"A post"}),/disabled/);}finally{if(previous===undefined)delete process.env.LINKEDIN_SKILLS_ALLOW_PUBLISH;else process.env.LINKEDIN_SKILLS_ALLOW_PUBLISH=previous;}
});

test("stale memory saves cannot overwrite a newer document and preserve its history",async()=>{
  const history:unknown[][]=[];let current={version:2,content:"A newer approved account"};
  const client={release(){},query:async(sql:string,args:unknown[]=[])=>{
    if(sql.startsWith("SELECT version"))return {rows:[current]};
    if(sql.startsWith("INSERT INTO linkedin_skill_memory_history"))history.push(args);
    if(sql.startsWith("INSERT INTO linkedin_skill_memory("))current={version:args[3] as number,content:args[2] as string};
    return {rows:[]};
  }};
  const pool={connect:async()=>client} as unknown as Pool;
  await assert.rejects(saveMemory(pool,"owner-a",{path:"references/story-bank.md",content:"An older edit",expectedVersion:1}),/changed/);
  assert.equal(current.content,"A newer approved account");
  const saved=await saveMemory(pool,"owner-a",{path:"references/story-bank.md",content:"A merged approved account",expectedVersion:2});
  assert.equal(saved.version,3);assert.equal(history[0][3],"A newer approved account");
});

test("private founder stories preserve the full approved source and its owner scope",async()=>{
  const text="filled: yes\n"+"A".repeat(9000);
  const pool={query:async(_sql:string,args:unknown[])=>{assert.equal(args[0],"owner-a");return {rows:[{content:text,version:3}]};}} as unknown as Pool;
  const evidence=await privateStoryEvidence(pool,"owner-a");
  assert.equal(evidence.map(chunk=>chunk.content).join(""),text);
  assert.ok(evidence.every(chunk=>chunk.claim_type==="founder_story" && String(chunk.metadata.evidence_scope).includes("personal experience only")));
});

test("stored intelligence is reused before any remote scraping request",async()=>{
  const pool={query:async(_sql:string,args:unknown[])=>{assert.equal(args[0],"https://www.linkedin.com/posts/example");return {rows:[{author_name:"An executive",raw_text:"Full stored post",url:"https://www.linkedin.com/posts/example"}]};}} as unknown as Pool;
  assert.equal((await storedPost(pool,"https://www.linkedin.com/posts/example/?tracking=123"))?.text,"Full stored post");
});

test("new directions supersede pending actions and stale approvals cannot be dispatched",async()=>{
  let superseded=false,sent=0;
  const client={release(){},query:async(sql:string)=>{
    if(sql.startsWith("SELECT *"))return {rows:[{skill:"linkedin-interviewer",status:"idle"}]};
    if(sql.includes("SET status='superseded'"))superseded=true;
    if(sql.includes("RETURNING id"))return {rows:[],rowCount:0};
    return {rows:[]};
  }};
  const pool={connect:async()=>client} as unknown as Pool;
  const boss={send:async()=>{sent++;return "job";}} as unknown as PgBoss;
  await enqueueSkillTurn(pool,boss,"owner-a","session-a","Use the new direction");
  assert.equal(superseded,true);assert.equal(sent,1);
  await assert.rejects(enqueueSkillTurn(pool,boss,"owner-a","session-a",undefined,"old-action"),/already processed/);
  assert.equal(sent,1);
});

test("large tool responses are never silently cut into invalid JSON",()=>{
  const message=JSON.parse(toolResultMessage("load_saved_posts",{text:"A".repeat(65000)}));
  assert.equal(message.resultOmitted,true);
  assert.ok(message.notice.includes("smaller page"));
});

test("Groq json_object payload parser extracts long unclipped responses cleanly",()=>{
  const longText="Day 1 - Resilience validation\n\n"+"Specific architectural detail about cleanroom verification. ".repeat(40);
  const parsed=parseGroqJsonObjectPayload(`<think>reasoning</think>\n\`\`\`json\n${JSON.stringify({response:longText,writingBrief:null,readResources:[],actions:[]})}\n\`\`\``) as {response:string};
  assert.ok(parsed.response.length>2000,"preserves long multi-line output past 1460 characters");
});

test("generateTurn injects role quality directives, keeps prompts within Groq 8K TPM, and avoids redundant root README bloat",async()=>{
  let capturedMessages: Array<[string,string]> = [];
  const pool={
    query:async(sql:string)=>{
      if(sql.includes("linkedin_skill_memory")) return {rows:[{path:"references/company-knowledge.md",content:"- filled: yes\nMeshDefend verifies backups.",version:1},{path:"references/content-plan.md",content:"- filled: yes\nExisting calendar slot.",version:2}]};
      if(sql.includes("linkedin_posts_corpus") || sql.includes("generated_drafts")) return {rows:[]};
      return {rows:[]};
    },
    connect:async()=>({query:async()=>({rows:[{active_job_id:"exec-1"}]}),release(){}}),
  } as unknown as Pool;
  const mockInvoke=(async(args:{messages:Array<[string,string]>})=>{
    capturedMessages=args.messages;
    return {response:"Detailed 7-day MeshDefend plan ready.",writingBrief:null,readResources:[],actions:[]};
  }) as unknown as typeof import("../llm.js").invokeStructured;
  const msgs=[{role:"user" as const,text:"Build a 7-day LinkedIn content calendar grounded in our recent signals."}];
  await generateTurn(pool,{sessionId:"sess-1",owner:"owner-1",executionId:"exec-1"},msgs,"linkedin-content-planner",mockInvoke);
  const sysText=capturedMessages[0]?.[1]??"";
  const humanText=capturedMessages[1]?.[1]??"";
  assert.ok(sysText.includes("ROLE QUALITY BAR:"));
  assert.ok(sysText.includes("Design a concrete multi-day LinkedIn calendar"));
  assert.ok(!humanText.includes("# LinkedIn Marketing Skills"),"omits redundant bundle README");
  assert.ok(sysText.length+humanText.length<18000,`expected compact prompt (<18k chars), got ${sysText.length+humanText.length}`);
});

test("relevantKnowledge queries shared workspace brand owner alongside user ownerOid",async()=>{
  let seenParams:unknown[]=[];
  const pool={query:async(_sql:string,params:unknown[])=>{seenParams=params;return {rows:[]};}} as unknown as Pool;
  await relevantKnowledge(pool,"cleanroom recovery",5,"entra:user-123");
  assert.equal(seenParams[2],"workspace");
  assert.equal(seenParams[3],"entra:user-123");
});
