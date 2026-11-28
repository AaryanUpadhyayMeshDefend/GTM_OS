import { EditorialOptionsSchema, editorialDirection, type EditorialOptions } from "./editorial.js";
import { END, START, StateGraph } from "@langchain/langgraph";
import type { Pool } from "pg";
import { z } from "zod";
import { embedTexts, invokeStructured } from "../llm.js";
import { state, SelectedSavedPostSchema, type LinkedInPipelineState, type SelectedSavedPost } from "./pipeline-state.js";
import { saveDraftBatch } from "./draft-store.js";
export { AngleBriefSchema, completeDraft, type AngleBrief, type SelectedSavedPost, type LinkedInPipelineState } from "./pipeline-state.js";
export { getTejasDraftReadiness } from "./draft-readiness.js";
import { createTrendSynthesizer } from "./trend-synthesizer.js";
import { createEvidenceGrounder } from "./evidence-grounder.js";
import { createTejasVoice } from "./tejas-voice.js";
import { createComplianceAuditor } from "./compliance-auditor.js";
import { useTextRetrieval } from "./retrieval.js";
import { researchTopic } from "./web-research.js";
import { freezeRunContext } from "./run-context.js";
import {assertRunActive} from "./cancellation.js";
import type { PipelineServices } from "./pipeline-services.js";
export function createLinkedInPipeline(pool: Pool, services: PipelineServices = { embedTexts, invokeStructured, researchTopic }) {
  async function checkpoint<T>(input: LinkedInPipelineState, step: string, work: () => Promise<T>): Promise<T> {
    await assertRunActive(pool,input.runId,input.ownerOid);
    const key=`editorial-v9:${useTextRetrieval() ? "text" : "vector"}:${step}`;
    const saved=await pool.query<{ result:T }>("SELECT result FROM linkedin_draft_checkpoints WHERE run_id=$1::uuid AND step_key=$2 AND owner_oid=$3",[input.runId,key,input.ownerOid]);
    if(saved.rows[0]) return saved.rows[0].result;
    const result=await work();
    await assertRunActive(pool,input.runId,input.ownerOid);
    await pool.query("INSERT INTO linkedin_draft_checkpoints (run_id,step_key,owner_oid,result) VALUES ($1::uuid,$2,$3,$4::jsonb) ON CONFLICT DO NOTHING",[input.runId,key,input.ownerOid,JSON.stringify(result)]);
    return result;
  }
  const trendSynthesizer = createTrendSynthesizer(pool, services);
  const evidenceGrounder = createEvidenceGrounder(pool, services);
  const tejasVoice = createTejasVoice(pool, services);
  const complianceAuditor = createComplianceAuditor(pool, services);

  const approvalInbox = async (input: LinkedInPipelineState) => {
    await assertRunActive(pool,input.runId,input.ownerOid);
    await saveDraftBatch(pool, input.drafts.map((draft) => {
      const audit = input.variationAudits.find(({ variation }) => variation === draft.variation);
      if (!audit) throw new Error("A draft cannot be saved without its own review.");
      return { run_id: input.runId, source_post_urn: input.sourceUrn || input.selectedSavedPosts[0]?.urn || null,
        variation_index: draft.variation === "A" ? 1 : draft.variation === "B" ? 2 : 3, draft_text: draft.text,
        evidence_score: audit.evidenceScore ?? 0, audit_details: audit, grounded_citations: input.groundedFacts,
        inferred_claims_warning: audit.passed ? null : { retry_count: input.retryCount,evidence_score: audit.evidenceScore,spans:audit.violations },
        status: audit.passed ? "pending_review" : "flagged_warning",owner_oid:input.ownerOid,author_profile_id:input.authorProfileId ?? null,
        source_urns: [...new Set([...input.selectedSavedPosts.map(({ urn }) => urn),...(input.angleBrief?.source_urns ?? [])])],
        source_urls: [...new Set([...input.selectedSavedPosts.map(({ url }) => url),...(input.angleBrief?.source_urls ?? [])])],
        audit_feedback:audit.violations.map(({ line,reason }) => `${reason} Line: ${line}`).join("\n"),
        user_prompt:editorialDirection(input.userPrompt, input.editorialOptions),selected_context:input.selectedSavedPosts };
    }));
  };

  const routeAfterTrend = (input: LinkedInPipelineState) => input.trigger === "weekly" || (input.formulaSelectionRequired && !input.selectedHookFormulaId) ? END : "evidenceGrounder";
  const routeAfterAudit = (input: LinkedInPipelineState) => input.auditPassed || input.retryCount >= 2 ? END : "tejasVoice";

  return new StateGraph(state)
    .addNode("trendSynthesizer", async (input) => checkpoint(input,"trend",async () => {
      const research = input.editorialOptions.webResearch && services.researchTopic
        ? await checkpoint(input,"web-research",()=>services.researchTopic!(pool,input.runId,[input.userPrompt,...input.selectedSavedPosts.map(({rawText})=>rawText.slice(0,1200))].join("\n"))) : null;
      const { brief, references, editorialBrief, webResearch } = await trendSynthesizer({...input,webResearch:research});
      return { angleBrief: brief, referencePosts: references, editorialBrief, webResearch };
    }))
    .addNode("evidenceGrounder", async (input) => checkpoint(input,"evidence-publication-v2",async () => ({ groundedFacts: await evidenceGrounder(input) })))
    .addNode("tejasVoice", async (input) => checkpoint(input,`voice:${input.drafts.length ? input.retryCount+1 : 0}`,async () => {
      const result = await tejasVoice(input);
      return result;
    }))
    .addNode("complianceAuditor", async (input) => {
      const result = await checkpoint(input,`audit:${input.retryCount}`,() => complianceAuditor(input));
      const feedback = result.violations.map(({ variation, line, reason }) => `${variation}: ${reason} Line: “${line}”`).join("\n") || "Draft review completed without outstanding violations.";
      if (result.passed || input.retryCount >= 2) {
        await approvalInbox({ ...input, auditPassed: result.passed, evidenceScore: result.evidenceScore, auditViolations: result.violations, auditFeedback: feedback, variationAudits: result.variationAudits });
      }
      return {
        variationAudits: result.variationAudits,
        auditPassed: result.passed,
        evidenceScore: result.evidenceScore,
        auditViolations: result.violations,
        auditFeedback: feedback,
      };
    })
    .addEdge(START, "trendSynthesizer")
    .addConditionalEdges("trendSynthesizer", routeAfterTrend)
    .addEdge("evidenceGrounder", "tejasVoice")
    .addEdge("tejasVoice", "complianceAuditor")
    .addConditionalEdges("complianceAuditor", routeAfterAudit)
    .compile();
}

export async function runLinkedInPipeline(pool: Pool, input: {
  runId: string;
  ownerOid: string;
  authorProfileId?: string | null;
  trigger: "draft" | "weekly";
  sourceUrn: string;
  selectedSavedPosts?: SelectedSavedPost[];
  userPrompt?: string;
  editorialOptions?: EditorialOptions;
  formulaSelectionRequired?: boolean;
  selectedHookFormulaId?: LinkedInPipelineState["selectedHookFormulaId"];
  handoffSessionId?:string;
}) {
  const frozen=await freezeRunContext(pool,input.runId,input.ownerOid,input.selectedSavedPosts??[],input.handoffSessionId);
  const selectedSavedPosts = z.array(SelectedSavedPostSchema).max(10).parse(frozen.selectedSavedPosts);
  const userPrompt = z.string().trim().max(4000).parse(input.userPrompt ?? "");
  const requestedOptions = EditorialOptionsSchema.parse(input.editorialOptions ?? {});
  const editorialOptions = input.formulaSelectionRequired ? { ...requestedOptions, variations: 1 as const } : requestedOptions;
  return createLinkedInPipeline(pool).invoke({
    runId: input.runId,
    ownerOid: input.ownerOid,
    authorProfileId: input.authorProfileId ?? null,
    trigger: input.trigger,
    sourceUrn: input.sourceUrn,
    selectedSavedPosts,
    userPrompt,
    editorialOptions,
    formulaSelectionRequired: input.formulaSelectionRequired ?? false,
    selectedHookFormulaId: input.selectedHookFormulaId ?? null,
    angleBrief: null,
    groundedFacts: [],
    founderExamples: [],
    approvedExamples: [],
    styleSourceIds: { founder: [], approved: [] },
    variationAudits: [],
    voiceRules: [],
    drafts: [],
    auditFeedback: "",
    auditViolations: [],
    auditPassed: false,
    evidenceScore: 0,
    retryCount: 0,
  });
}
