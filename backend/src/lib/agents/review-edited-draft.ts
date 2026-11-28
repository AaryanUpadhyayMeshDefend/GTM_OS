import {getRunContext} from "./run-context.js";
import type {Pool} from "pg";
import {z} from "zod";
import {embedTexts,invokeStructured} from "../llm.js";
import {createComplianceAuditor} from "./compliance-auditor.js";
import {EditorialOptionsSchema} from "./editorial.js";
import {VerifiedFactSchema} from "./draft-quality.js";
import type {LinkedInPipelineState} from "./pipeline-state.js";

export const needsDraftReview=(row:{audited_text?:string|null;draft_text:string;audit_details?:unknown},text:string)=>!row.audit_details || text!==(row.audited_text??row.draft_text);
export async function reviewEditedDraft(pool:Pool,row:Record<string,any>,text:string,owner:string){
  const variation=String.fromCharCode(64+row.variation_index) as "A"|"B"|"C";
  const input:LinkedInPipelineState={runId:row.run_id,ownerOid:owner,authorProfileId:row.author_profile_id ?? null,trigger:"draft",sourceUrn:row.source_post_urn??"",selectedSavedPosts:row.selected_context??[],referencePosts:row.selected_context??[],editorialOptions:EditorialOptionsSchema.parse({webResearch:false}),formulaSelectionRequired:false,selectedHookFormulaId:null,editorialBrief:null,userPrompt:row.user_prompt??"",webResearch:null,angleBrief:null,groundedFacts:z.array(VerifiedFactSchema).parse(row.grounded_citations??[]),founderExamples:[],approvedExamples:[],styleSourceIds:{founder:[],approved:[]},voiceRules:[],variationAudits:[],drafts:[{variation,hook:text.split(/\r?\n/,1)[0].slice(0,210),text}],auditFeedback:"",auditViolations:[],auditPassed:false,evidenceScore:null,retryCount:0};
  const frozen=await getRunContext(pool,row.run_id,owner);
  input.voiceRules=[...(frozen?.knowledge.filter(item=>item.claim_type==="voice_rule").map(item=>item.content)??[]),...(frozen?.documents.filter(item=>item.path==="references/voice-profile.md").map(item=>item.content)??[])];
  const result=await createComplianceAuditor(pool,{embedTexts,invokeStructured})(input);
  return result.variationAudits[0];
}
