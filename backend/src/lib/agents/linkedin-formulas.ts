import { z } from "zod";
import { sourceFounderAngleRecipes, sourceHookFormulaRecipes } from "./linkedin-skill-library.js";

// Goal mappings follow the Post Writer's engagement-goal split. A blank goal means
// the formula is selected for topic fit, not for a promised engagement outcome.
const goalsByFormula: Record<string, readonly ("comments" | "reposts" | "likes" | "saves")[]> = {
  F2: ["reposts"], F4: ["comments"], F7: ["saves"], F8: ["reposts", "saves"], F9: ["comments"],
  F10: ["comments"], F11: ["likes"], F12: ["comments"], F13: ["likes"], F14: ["reposts"],
  F15: ["saves"], F16: ["likes"], F17: ["comments"], F18: ["comments", "reposts"],
  F19: ["comments", "saves"], F20: ["reposts"],
};

const formulaSafety = {
  F1: ["The subject is platform/category exposure and the risks can be supported.", "Avoid repetitive lines and unverified product-as-fix claims."],
  F2: ["There is credible evidence that an established approach is changing or ending.", "Do not declare an era over without strong, current evidence."],
  F3: ["The user supplies a real before-and-after experience or operating change.", "Never invent Tejas's personal timeline, results, or feelings."],
  F4: ["A dated first-person fact is supplied or verified in approved founder material.", "No manufactured vulnerability or inferred first-person history."],
  F5: ["There is a genuine experiment with an observable result.", "Do not invent commitments, results, or metrics."],
  F6: ["The user confirms a real useful deliverable exists and wants to share it.", "Never use keyword-for-comment bait or promise an unavailable resource."],
  F7: ["Exact, attributable cost records are provided.", "Do not invent precise numbers or imply unprovided accounting data."],
  F8: ["A fair, sourced comparison is available and genuinely helps the reader.", "No fabricated savings, product claims, or false equivalence."],
  F9: ["A real surprising observation has a clear, useful explanation.", "No clickbait, invented backstage story, or delayed payoff."],
  F10: ["A defensible disagreement can be grounded in evidence or clearly labeled reasoning.", "Avoid controversy for its own sake and unsupported historical claims."],
  F11: ["A real, attributable story with human stakes is available.", "Never invent scenes, people, dialogue, or emotion."],
  F12: ["A real audience pressure or misconception is present in the evidence.", "Avoid generic reassurance and fabricated personal candor."],
  F13: ["A real policy, process, or product change has a clear beneficial replacement.", "Do not create fake bad news or dress a harmful change as good news."],
  F14: ["The user provides names and concrete contributions to acknowledge.", "No invented relationships, acts, or engagement-bait tagging."],
  F15: ["A complex idea can be simplified without losing important technical meaning.", "Avoid condescension, oversimplification, and emoji-heavy glossary templates."],
  F16: ["A specific, approved founder-life detail is available and relevant.", "Never invent family details, personal moments, or false vulnerability."],
  F17: ["Two supportable examples isolate one variable.", "Do not fabricate anecdotes or call a comparison proof when other variables differ."],
  F18: ["The audience faces a genuine choice with a defensible synthesis.", "Do not strawman the alternatives or force a third option."],
  F19: ["Both a true observation and sufficiently strong supporting evidence are available.", "Never invent first-person experience or unsourced statistics."],
  F20: ["There is a meaningful, supportable time-based comparison.", "Do not invent forecasts or force a contrast where evidence does not support it."],
} as const;

const formulaSummaries: Record<string, string> = {
  F1: "Escalate related platform risks, then land on a concrete operating implication.",
  F2: "Use dated evidence to explain why an old category or assumption is changing.",
  F3: "Contrast two real periods and explain the change between them.",
  F4: "Anchor a real decision to a date and its specific consequence.",
  F5: "Make a testable claim and report what a real public test established.",
  F6: "Offer a real, useful resource without gating access or baiting comments.",
  F7: "Explain verified costs line by line and draw an operating lesson.",
  F8: "Compare real paid and free approaches fairly and show where each fits.",
  F9: "Open a specific curiosity gap and resolve it immediately.",
  F10: "Challenge a common belief with evidence or clearly framed reasoning.",
  F11: "Enter a verified high-stakes moment already in progress.",
  F12: "Offer earned, specific reassurance to a defined reader.",
  F13: "Explain a real change and the verified improvement it makes.",
  F14: "Recognize real people for specific contributions.",
  F15: "Explain one technical idea plainly without losing its meaning.",
  F16: "Use a real everyday detail to make seniority feel human.",
  F17: "Compare two verified cases that differ in one important variable.",
  F18: "Show why two real options share a limitation, then explain a concrete third path.",
  F19: "Connect a real observation to verified evidence and an operating decision.",
  F20: "Show how two supported approaches move differently over time.",
};

export const hookFormulas = sourceHookFormulaRecipes.map((source) => {
  const [useWhen, caution] = formulaSafety[source.id as keyof typeof formulaSafety];
  const reference = source.reference.replace(/\s*Canonical draft:.*$/u, "").trim();
  const referenceKind = /^F(?:1|2|3|4|5|6|7|8|9|10)$/.test(source.id)
    ? "baseline_engagement"
    : /^F(?:11|12|13|14|15|16)$/.test(source.id) ? "absolute_or_proxy" : "structural_no_single_reference";
  return {
    ...source,
    reference,
    referenceKind,
    goals: goalsByFormula[source.id] ?? [],
    shape: formulaSummaries[source.id] ?? source.name,
    useWhen,
    caution,
  };
});

export const HookFormulaIdSchema = z.string().trim().min(2).max(40).regex(/^[A-Z0-9_-]+$/i);
export type HookFormulaId = string;
export type HookFormula = typeof hookFormulas[number];

const angleSafety: Record<string, string> = {
  A1: "Use only verified product or operating mechanisms; never imply an unsupported category or capability.",
  A2: "Requires a verified post-to-relationship, hire, or deal outcome; otherwise do not use the story template.",
  A3: "Requires a real target reader or explicit experiment; do not claim a result before it happens.",
  A4: "Use only supplied, approved resource, sales-cycle, or fundraising numbers.",
  A5: "Requires a verified founder project, timeline, and outcome; do not invent build history.",
  A6: "Use an approved viewpoint or operating example; do not invent a personal moment.",
  A7: "Requires a verified product or design mechanism and its actual guardrails.",
  A8: "Use a concrete example from the prompt, approved materials, or verified evidence.",
  A9: "Requires an approved delegation policy or a clearly labeled proposal, not a claimed past event.",
  A10: "Requires a concrete review process; present future-stage comparisons as proposals unless verified.",
};

const meshdefendAngleLabels:Record<string,string>={
  A1:"Explain the business category",A2:"Content that starts buyer conversations",
  A3:"Write for a specific buyer",A4:"Prioritise high-value opportunities",
  A5:"Long-term operating lessons",A6:"Human judgement and AI",
  A7:"Design for useful discovery",A8:"Replace vague claims with specifics",
  A9:"Decide what needs human review",A10:"Review processes that improve",
};
export const founderAngles = sourceFounderAngleRecipes.map((source) => ({
  id: source.id,
  name: meshdefendAngleLabels[source.id]??source.name,
  sourceName:source.name,
  territory: source.tension,
  requires: angleSafety[source.id] ?? source.when,
  tension: source.tension,
  when: source.when,
  goalFormula: source.goalFormula,
  formulaIds: source.formulaIds,
  skeleton: source.skeleton,
  why: source.why,
  trap: source.trap,
}));

export const FounderAngleIdSchema = z.string().trim().min(2).max(40).regex(/^[A-Z0-9_-]+$/i);
export const FounderAngleSchema = z.object({
  angle_id: FounderAngleIdSchema,
  why_it_fits: z.string().trim().min(1).max(400),
}).strict();

export const FormulaChoiceSchema = z.object({
  formula_id: HookFormulaIdSchema,
  why_it_fits: z.string().trim().min(1).max(400),
}).strict();

export const FormulaGoalSchema = z.enum(["auto", "comments", "reposts", "likes", "saves"]);

export function formulaById(id: HookFormulaId): HookFormula {
  const formula = hookFormulas.find((item) => item.id === id);
  if (!formula) throw new Error("The selected writing formula is no longer available.");
  return formula;
}

export function resolveFormulaById(
  id: string,
  customFrameworks?: Array<{ code: string; kind: string; name: string; summary: string; skeleton: string; metadata: Record<string, unknown> }>,
) {
  const custom = customFrameworks?.find((f) => f.kind === "formula" && f.code === id);
  if (custom) {
    return {
      id: custom.code,
      name: custom.name,
      shape: custom.summary || custom.name,
      skeleton: custom.skeleton || custom.summary,
      goals: (Array.isArray(custom.metadata.goals) ? custom.metadata.goals : []) as string[],
      useWhen: String(custom.metadata.useWhen ?? custom.summary ?? ""),
      caution: String(custom.metadata.caution ?? ""),
      reference: String(custom.metadata.reference ?? "Custom workspace framework"),
      referenceKind: String(custom.metadata.referenceKind ?? "structural_no_single_reference") as "baseline_engagement" | "absolute_or_proxy" | "structural_no_single_reference",
      why: String(custom.metadata.why ?? custom.summary ?? ""),
      reachNote: String(custom.metadata.reachNote ?? ""),
    };
  }
  return formulaById(id);
}

export function founderAngleById(id: string) {
  return founderAngles.find((angle) => angle.id === id) ?? null;
}

export function resolveAngleById(
  id: string,
  customFrameworks?: Array<{ code: string; kind: string; name: string; summary: string; skeleton: string; metadata: Record<string, unknown> }>,
) {
  const custom = customFrameworks?.find((f) => f.kind === "angle" && f.code === id);
  if (custom) {
    return {
      id: custom.code,
      name: custom.name,
      sourceName: custom.name,
      territory: custom.summary || custom.name,
      requires: String(custom.metadata.requires ?? ""),
      tension: String(custom.metadata.tension ?? custom.summary ?? ""),
      when: String(custom.metadata.when ?? ""),
      goalFormula: String(custom.metadata.goalFormula ?? ""),
      formulaIds: (Array.isArray(custom.metadata.formulaIds) ? custom.metadata.formulaIds : []) as string[],
      skeleton: custom.skeleton || custom.summary,
      why: String(custom.metadata.why ?? ""),
      trap: String(custom.metadata.trap ?? ""),
    };
  }
  return founderAngleById(id);
}

export function formulaCatalogForPlanner() {
  return hookFormulas.map(({ id, name, goals, useWhen, caution, reference, referenceKind }) => ({
    id, name, goals, useWhen, caution, reference, referenceKind,
  }));
}

export function founderAngleCatalogForPlanner() {
  return founderAngles.map(({ id, name, tension, when, goalFormula, formulaIds, requires }) => ({
    id, name, tension, when, goalFormula, formulaIds, requires,
  }));
}
