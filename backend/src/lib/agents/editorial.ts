import { z } from "zod";
import { FormulaChoiceSchema, FormulaGoalSchema, FounderAngleSchema } from "./linkedin-formulas.js";

export const EditorialOptionsSchema = z.object({
  postType: z.enum(["auto", "technical", "ceo_perspective", "practical", "product", "market_commentary"]).default("auto"),
  audience: z.enum(["auto", "founder", "operator", "marketer", "ciso", "cto", "board", "buyer"]).default("auto"),
  length: z.enum(["auto", "short", "standard", "deep"]).default("standard"),
  companyMention: z.enum(["auto", "include", "avoid"]).default("auto"),
  variations: z.union([z.literal(1), z.literal(3)]).default(1),
  engagementGoal: FormulaGoalSchema.default("auto"),
  webResearch: z.boolean().default(true),
}).strict();
export type EditorialOptions = z.infer<typeof EditorialOptionsSchema>;
export const EditorialBriefSchema = z.object({
  audience: z.string().min(1).max(300),
  purpose: z.string().min(1).max(500),
  central_message: z.string().min(1).max(800),
  reader_takeaway: z.string().min(1).max(800),
  angle_rationale: z.string().min(1).max(800),
  company_mention: z.enum(["include", "avoid"]),
  founder_angle: FounderAngleSchema.nullable(),
  hook_formula_choices: z.array(FormulaChoiceSchema).min(2).max(3),
}).strict().superRefine(({ hook_formula_choices }, context) => {
  if (new Set(hook_formula_choices.map(({ formula_id }) => formula_id)).size !== hook_formula_choices.length) {
    context.addIssue({ code: "custom", path: ["hook_formula_choices"], message: "Each formula option must be distinct." });
  }
});
export type EditorialBrief = z.infer<typeof EditorialBriefSchema>;

const genreGuidance: Record<EditorialOptions["postType"], string> = {
  auto: "Choose the format that best serves this specific idea; do not reuse a fixed hook-body-takeaway template.",
  technical: "Explain one non-obvious mechanism, limitation or engineering trade-off with enough concrete detail to teach a practitioner something. Avoid a glossary or generic checklist.",
  ceo_perspective: "Make a defensible leadership judgement about a decision, incentive, priority or business trade-off. Explain the reasoning without inventing personal experience or turning it into a technical checklist.",
  practical: "Solve one specific operating problem. Explain the context, the decision and why the proposed action helps; avoid a long list of obvious best practices.",
  product: "Start from a specific buyer problem and explain the useful application. Only verified internal evidence may establish MeshDefend capabilities or differentiation. Omit unsubstantiated product claims.",
  market_commentary: "Identify what actually changed, establish its date and significance from sources, then develop a useful interpretation. Avoid merely summarizing news or attaching generic advice to an event.",
};

export function editorialDirection(
  prompt: string,
  options: EditorialOptions,
  dynamic?: {
    companyName?: string;
    maxPostChars?: number;
    lengthPresets?: {
      short: { min: number; max: number; label: string };
      standard: { min: number; max: number; label: string };
      deep: { min: number; max: number; label: string };
    };
    postTypes?: Array<{ key: string; guidance: string }>;
  },
): string {
  const companyName = dynamic?.companyName || "MeshDefend";
  const maxChars = dynamic?.maxPostChars || 3000;
  const presets = dynamic?.lengthPresets;
  const target = options.length === "short"
    ? (presets ? `Short: target ${presets.short.min}–${presets.short.max} characters.` : "Short: target 300–500 characters.")
    : options.length === "deep"
      ? (presets ? `Long: target ${presets.deep.min}–${presets.deep.max} characters.` : "Long: target 1,500–1,900 characters.")
      : (presets ? `Medium: target ${presets.standard.min}–${presets.standard.max} characters (the default when no length is specified).` : "Medium: target 900–1,300 characters (the default when no length is specified).");
  const customGuidance = dynamic?.postTypes?.find((p) => p.key === options.postType)?.guidance;
  const guidance = (customGuidance || genreGuidance[options.postType]).replace(/MeshDefend/g, companyName);
  return [
    prompt,
    `Post type: ${options.postType}. Audience: ${options.audience}. Engagement goal: ${options.engagementGoal}. ${companyName} mention: ${options.companyMention}.`,
    guidance,
    `${target} The user's explicit length instruction in the writing direction takes precedence. Never exceed ${maxChars.toLocaleString()} characters.`,
  ].filter(Boolean).join("\n");
}

const words = (text: string) => text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
// Technical names can overlap; a twelve-word verbatim passage needs an editorial review.
export function copiedPassage(draft: string, sources: string[]): string | null {
  const draftWords = words(draft);
  for (const source of sources) {
    const sourceWords = words(source);
    const phrases = new Set(Array.from({ length: Math.max(0, sourceWords.length - 11) }, (_, i) => sourceWords.slice(i, i + 12).join(" ")));
    for (let i = 0; i <= draftWords.length - 12; i++) {
      const passage = draftWords.slice(i, i + 12).join(" ");
      if (phrases.has(passage)) return passage;
    }
  }
  return null;
}
