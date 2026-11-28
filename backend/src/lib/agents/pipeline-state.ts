import { EditorialOptionsSchema, type EditorialOptions, type EditorialBrief } from "./editorial.js";
import { Annotation } from "@langchain/langgraph";
import { z } from "zod";
import { DraftSchema, type Draft, type VerifiedFact, type VariationAudit } from "./draft-quality.js";
import type { Research } from "./web-research.js";
import type { HookFormulaId } from "./linkedin-formulas.js";
export const AngleBriefSchema = z.object({
  core_tension: z.string().min(1).max(1200),
  target_persona: z.string().min(1).max(300),
  contrarian_angle: z.string().min(1).max(1600),
  source_urns: z.array(z.string().min(1)).max(30),
  source_urls: z.array(z.string().url()).max(30),
}).strict();
export type AngleBrief = z.infer<typeof AngleBriefSchema>;

export const SelectedSavedPostSchema = z.object({
  urn: z.string().min(1).max(500),
  authorName: z.string().min(1).max(300),
  rawText: z.string().min(1).max(12000),
  url: z.string().url().max(2048),
}).strict();
export type SelectedSavedPost = z.infer<typeof SelectedSavedPostSchema>;

export function completeDraft(draft: Draft): Draft {
  const hook = draft.hook.trim();
  const body = draft.text.trim();
  return DraftSchema.parse({ ...draft, hook, text: body.toLowerCase().startsWith(hook.toLowerCase()) ? body : `${hook}\n\n${body}` });
}

export const state = Annotation.Root({
  runId: Annotation<string>(),
  ownerOid: Annotation<string>(),
  authorProfileId: Annotation<string | null>({ reducer: (_, next) => next, default: () => null }),
  trigger: Annotation<"draft" | "weekly">(),
  sourceUrn: Annotation<string>(),
  selectedSavedPosts: Annotation<SelectedSavedPost[]>({ reducer: (_, next) => next, default: () => [] }),
  referencePosts: Annotation<SelectedSavedPost[]>({ reducer: (_, next) => next, default: () => [] }),
  editorialOptions: Annotation<EditorialOptions>({ reducer: (_, next) => next, default: () => EditorialOptionsSchema.parse({}) }),
  formulaSelectionRequired: Annotation<boolean>({ reducer: (_, next) => next, default: () => false }),
  selectedHookFormulaId: Annotation<HookFormulaId | null>({ reducer: (_, next) => next, default: () => null }),
  editorialBrief: Annotation<EditorialBrief | null>({ reducer: (_, next) => next, default: () => null }),
  userPrompt: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
  webResearch: Annotation<Research | null>({ reducer: (_, next) => next, default: () => null }),
  angleBrief: Annotation<AngleBrief | null>({ reducer: (_, next) => next, default: () => null }),
  groundedFacts: Annotation<VerifiedFact[]>({ reducer: (_, next) => next, default: () => [] }),
  founderExamples: Annotation<string[]>({ reducer: (_, next) => next, default: () => [] }),
  approvedExamples: Annotation<string[]>({ reducer: (_, next) => next, default: () => [] }),
  styleSourceIds: Annotation<{ founder: string[]; approved: string[] }>({ reducer: (_, next) => next, default: () => ({ founder: [], approved: [] }) }),
  voiceRules: Annotation<string[]>({ reducer: (_, next) => next, default: () => [] }),
  variationAudits: Annotation<VariationAudit[]>({ reducer: (_, next) => next, default: () => [] }),
  drafts: Annotation<Draft[]>({ reducer: (_, next) => next, default: () => [] }),
  auditFeedback: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
  auditViolations: Annotation<Array<{ variation: string; line: string; reason: string; kind: string }>>({ reducer: (_, next) => next, default: () => [] }),
  auditPassed: Annotation<boolean>({ reducer: (_, next) => next, default: () => false }),
  evidenceScore: Annotation<number | null>({ reducer: (_, next) => next, default: () => null }),
  retryCount: Annotation<number>({ reducer: (_, next) => next, default: () => 0 }),
});
export type LinkedInPipelineState = typeof state.State;

