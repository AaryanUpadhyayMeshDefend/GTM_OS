import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { AuditSchema, groundedAuditSchema, failClosedAudit, evaluateAudits, mergeDrafts, wordLimit, type Draft, type VerifiedFact } from "./draft-quality.js";
import { canReusePost, type CorpusPost } from "./signal-harvester.js";
import { modelFor } from "../llm.js";

const draft: Draft = { variation:"A",hook:"A practical recovery question",text:"A practical recovery question\n\nConsider testing who owns the recovery decision before your next exercise.\n\nWhat would your team need to verify first?" };
const fact: VerifiedFact = { id:randomUUID(),source_id:randomUUID(),claim:"The author recommends recovery testing.",evidence:"Consider testing who owns the recovery decision before your next exercise.",label:"VERIFIED_EXTERNAL",evidence_scope:"Attribution only",source_file:"post/1",source_url:"https://www.linkedin.com/posts/1" };
const editorialReview = Object.fromEntries(["argument","reader_gain","development","precision","flow","natural_voice","audience_fit"].map((key)=>[key,{passed:true,rationale:"Specific operational recommendation developed clearly.",line:""}]));
const review = (changes: Record<string,unknown> = {}, text = draft.text) => AuditSchema.parse({ audits:[{ variation:"A",editorial_review:editorialReview,segments:[{ text,kind:"recommendation",citations:[],supported:true,reason:"" }],repetition_match:null,tone_violations:[],instruction_violations:[],...changes }] }).audits;

test("Post Writer closing question is specific and stays at the end", () => {
  const noClose = { ...draft, text:"A documented recovery plan can leave ownership unclear.\n\nExercise who can authorize restoration." };
  assert.ok(evaluateAudits([noClose],review({},noClose.text),[],[],"")[0].violations.some(({kind,reason}) => kind==="humanizer" && reason.includes("experience-anchored question")));
  const earlyQuestion = { ...draft, text:"Who owns the decision?\n\nExercise who can authorize restoration.\n\nWhat would your team verify first?" };
  assert.ok(evaluateAudits([earlyQuestion],review({},earlyQuestion.text),[],[],"")[0].violations.some(({kind,reason}) => kind==="humanizer" && reason.includes("questions for the close")));
  const explicitStatement = { ...noClose, text:"A documented recovery plan can leave ownership unclear.\n\nExercise who can authorize restoration." };
  assert.ok(!evaluateAudits([explicitStatement],review({},explicitStatement.text),[],[],"End with a statement and no question.")[0].violations.some(({kind,reason}) => kind==="humanizer" && reason.includes("experience-anchored question")));
});

test("generic closing questions are rejected", () => {
  const generic = { ...draft, text:"A documented recovery plan can leave ownership unclear.\n\nExercise who can authorize restoration.\n\nThoughts?" };
  assert.ok(evaluateAudits([generic],review({},generic.text),[],[],"")[0].violations.some(({kind,reason}) => kind==="humanizer" && reason.includes("generic engagement prompt")));
});

test("opinions have no invented 100% score and require complete review coverage", () => {
  const [result] = evaluateAudits([draft],review(),[fact],[],"");
  assert.equal(result.evidenceScore,null);
  assert.equal(result.passed,true);
  const [incomplete] = evaluateAudits([draft],review({ segments:[{ text:draft.hook,kind:"opinion",citations:[],supported:true,reason:"" }] }),[fact],[],"");
  assert.equal(incomplete.passed,false);
  assert.equal(incomplete.violations[0].kind,"audit_coverage");
});

test("a personal experience cannot verify a product or customer claim",()=>{
  const personal={...fact,label:"USER_APPROVED_EXPERIENCE" as const};
  const segments=[{text:draft.text,kind:"fact" as const,citations:[{fact_id:personal.id,quote:personal.evidence}],supported:true,reason:"Personal account"}];
  const result=evaluateAudits([draft],review({segments}),[personal],[],"")[0];
  assert.equal(result.evidenceScore,0);assert.equal(result.passed,false);
});

test("a known evidence ID without an exact supporting quotation cannot pass", () => {
  const segment = { text:draft.text,kind:"fact",citations:[{ fact_id:fact.id,quote:"A quotation that does not occur in this evidence." }],supported:true,reason:"" };
  assert.equal(evaluateAudits([draft],review({ segments:[segment] }),[fact],[],"")[0].passed,false);
  segment.citations[0].quote=fact.evidence;
  assert.equal(evaluateAudits([draft],review({ segments:[segment] }),[fact],[],"")[0].evidenceScore,1);
  segment.citations[0].fact_id=randomUUID();
  assert.equal(evaluateAudits([draft],review({ segments:[segment] }),[fact],[],"")[0].evidenceScore,0);
});

test("approved history, word limits and exact requested labels are enforced", () => {
  assert.equal(wordLimit("Keep this under 150 words."),149);
  assert.equal(wordLimit("at most 90 words"),90);
  assert.ok(evaluateAudits([draft],review(),[],[draft.text],"under 5 words")[0].violations.some(({kind}) => kind==="repetition"));
  assert.ok(evaluateAudits([draft],review(),[],[],"under 5 words")[0].violations.some(({kind}) => kind==="word_limit"));
  const b: Draft={...draft,variation:"B",hook:"A separate practical question",text:"A separate practical question\n\nConsider documenting each recovery handoff before the next exercise."};
  assert.equal(mergeDrafts([draft,b],[{...b,text:b.text+" Then test it."}],["B"])[0],draft);
  assert.throws(() => mergeDrafts([draft,b],[draft],["B"]));
  assert.throws(() => evaluateAudits([draft],[],[],[],""));
});

test("changed post text invalidates vectors even when the model has not changed", () => {
  const existing={embedding_model:modelFor("embedding"),has_embedding:true,raw_text:"Original source text"};
  assert.equal(canReusePost(existing,{raw_text:existing.raw_text} as CorpusPost),true);
  assert.equal(canReusePost(existing,{raw_text:"Corrected source text"} as CorpusPost),false);
  assert.equal(canReusePost({...existing,has_embedding:false},{raw_text:existing.raw_text} as CorpusPost),false);
});

test("an accurate but generic draft is sent back for editorial correction", () => {
  const [result] = evaluateAudits([draft], review({ editorial_violations: [{ line:draft.hook,reason:"Replace the generic hook with the specific decision the reader faces." }] }), [], [], "");
  assert.equal(result.passed,false);
  assert.equal(result.violations[0].kind,"editorial");
});

test("a complete factual audit cannot pass when a required writing dimension fails",()=>{
  const audits=review({editorial_review:{...editorialReview,reader_gain:{passed:false,rationale:"Explain which decision changes instead of repeating familiar advice.",line:draft.hook}}});
  const result=evaluateAudits([draft],audits,[],[],"")[0];
  assert.equal(result.coverageComplete,true);
  assert.equal(result.passed,false);
  assert.ok(result.violations.some(({reason})=>reason.includes("reader gain")));
  assert.throws(()=>review({editorial_review:{}}),"Missing dimensions must fail schema validation.");
});

test("reviewer paraphrases are corrected before the writer receives factual feedback",()=>{
  const invalid=review({segments:[{text:draft.text,kind:"fact",supported:true,reason:"Supported",citations:[{fact_id:fact.id,quote:"A paraphrase that is absent from the actual evidence."}]}]});
  assert.equal(groundedAuditSchema([fact]).safeParse({audits:invalid}).success,false);
  invalid[0].segments[0].citations[0].quote=fact.evidence;
  assert.equal(groundedAuditSchema([fact]).safeParse({audits:invalid}).success,true);
});

test("persistent reviewer citation mistakes become unsupported claims, never an invented pass",()=>{
  const invalid=review({segments:[{text:draft.text,kind:"fact",supported:true,reason:"Supposed support",citations:[{fact_id:fact.id,quote:"A quotation that is not in the evidence at all."}]}]});
  const safe=failClosedAudit({audits:invalid},[fact]);
  assert.equal(safe.audits[0].segments[0].supported,false);
  assert.equal(evaluateAudits([draft],safe.audits,[fact],[],"")[0].passed,false);
  assert.throws(()=>failClosedAudit({audits:[]},[fact]));
});
