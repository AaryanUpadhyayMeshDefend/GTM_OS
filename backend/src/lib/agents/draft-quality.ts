import { z } from "zod";
import { EditorialReviewSchema, editorialDimensions, type EditorialReview } from "./editorial-review.js";

export const DraftSchema = z.object({
  variation: z.enum(["A", "B", "C"]), hook: z.string().trim().min(1).max(210), text: z.string().trim().min(40).max(3000),
}).strict();
export type Draft = z.infer<typeof DraftSchema>;
export type Violation = { variation: string; line: string; reason: string; kind: string };
export const VerifiedFactSchema = z.object({
  id: z.string().uuid(), source_id: z.string().uuid(), claim: z.string().min(1).max(1200),
  evidence: z.string().min(1).max(5000), label: z.enum(["VERIFIED_INTERNAL", "VERIFIED_EXTERNAL", "USER_APPROVED_EXPERIENCE"]),
  evidence_scope: z.string().min(1).max(400), source_file: z.string().min(1), source_url: z.union([z.string().url(), z.literal("")]),
}).strict();
export type VerifiedFact = z.infer<typeof VerifiedFactSchema>;
export const AuditSchema = z.object({ audits: z.array(z.object({
  variation: z.enum(["A", "B", "C"]),
  editorial_review: EditorialReviewSchema,
  segments: z.array(z.object({
    text: z.string().min(1).max(3000), kind: z.enum(["fact", "mixed", "opinion", "recommendation", "question"]),
    citations: z.array(z.object({ fact_id: z.string().uuid(), quote: z.string().min(1).max(5000) }).strict()).max(10),
    supported: z.boolean(), reason: z.string().max(500),
  }).strict()).min(1).max(100),
  repetition_match: z.object({ previous_excerpt:z.string().min(20).max(1500),draft_excerpt:z.string().min(20).max(1500),reason:z.string().min(1).max(500) }).strict().nullable(),
  tone_violations: z.array(z.object({ line: z.string().min(1).max(500), reason: z.string().min(1).max(500) }).strict()).max(30),
  editorial_violations: z.array(z.object({ line: z.string().min(1).max(500), reason: z.string().min(1).max(500) }).strict()).max(20).default([]),
  instruction_violations: z.array(z.object({ line: z.string().min(1).max(500), reason: z.string().min(1).max(500) }).strict()).max(30),
}).strict()).min(1).max(3) }).strict();
export type VariationAudit = {
  variation: Draft["variation"]; evidenceScore: number | null; totalClaims: number; supportedClaims: number;
  coverageComplete: boolean; passed: boolean; editorialReview?: EditorialReview; violations: Violation[]; segments: z.infer<typeof AuditSchema>["audits"][number]["segments"];
};
export const bannedPhrases = ["game changer", "revolutionary", "unlock", "seamlessly", "cutting-edge", "synergy", "world-class", "best-in-class"];
export const normalizeWhitespace = (text: string) => text.normalize("NFKC").replace(/\s+/gu, " ").trim();
export function failClosedAudit(output:unknown,facts:VerifiedFact[]){
  const audit=AuditSchema.parse(output);
  const sources=new Map(facts.map(fact=>[fact.id,fact]));
  for(const variation of audit.audits)for(const segment of variation.segments){
    if(!["fact","mixed"].includes(segment.kind) || !segment.supported)continue;
    if(!segment.citations.length || segment.citations.some(citation=>{const fact=sources.get(citation.fact_id);return !fact || normalizeWhitespace(citation.quote).length<12 || !normalizeWhitespace(fact.evidence).includes(normalizeWhitespace(citation.quote));})){
      segment.supported=false;segment.reason="The reviewer could not provide an exact supporting quotation. Treat this claim as unsupported and rewrite or review it.";
    }
  }
  return audit;
}
const normalizeWords = (text: string) => normalizeWhitespace(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export function groundedAuditSchema(facts: VerifiedFact[]) {
  const sources=new Map(facts.map((fact)=>[fact.id,fact]));
  return AuditSchema.superRefine(({audits},context)=>{
    audits.forEach((audit,index)=>audit.segments.forEach((segment,segmentIndex)=>{
      if (!segment.supported || !["fact","mixed"].includes(segment.kind)) return;
      if (!segment.citations.length || segment.citations.some(({fact_id,quote})=>{
        const fact=sources.get(fact_id);
        return !fact || normalizeWhitespace(quote).length<12 || !normalizeWhitespace(fact.evidence).includes(normalizeWhitespace(quote));
      })) context.addIssue({code:"custom",path:["audits",index,"segments",segmentIndex,"citations"],message:"A supported factual segment requires exact quotations copied from the evidence field of known facts, not their claim field or a paraphrase. Correct the citation; if the segment is editorial reasoning classify it appropriately; otherwise mark unsupported."});
    }));
  });
}

export function wordLimit(prompt: string): number | null {
  const matches = [...prompt.matchAll(/(?:under|below|less than|at most|up to|maximum(?: of)?|max|no more than|within|keep.{0,20}?under)\s+(\d{1,4})\s*words?/gi)];
  const limits = matches.map((match) => Number(match[1]) - (/\b(?:under|below|less than)\s+\d/i.test(match[0]) ? 1 : 0)).filter((limit) => limit > 0);
  return limits.length ? Math.min(...limits) : null;
}

export type DynamicQualityOptions = {
  bannedPhrases?: string[];
  requireClosingQuestion?: boolean;
  allowQuestionHooks?: boolean;
  companyNames?: string[];
  maxPostChars?: number;
};

function escapeRegexForQuality(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function evaluateAudits(
  drafts: Draft[],
  audits: z.infer<typeof AuditSchema>["audits"],
  facts: VerifiedFact[],
  history: string[],
  prompt: string,
  dynamic?: DynamicQualityOptions,
): VariationAudit[] {
  if (audits.length !== drafts.length || new Set(audits.map(({ variation }) => variation)).size !== drafts.length
    || audits.some(({ variation }) => !drafts.some((draft) => draft.variation === variation))) throw new Error("Auditor returned missing, duplicate, or unexpected variations.");
  const activeBanned = dynamic?.bannedPhrases ?? bannedPhrases;
  const requireClosingQuestion = dynamic?.requireClosingQuestion ?? true;
  const allowQuestionHooks = dynamic?.allowQuestionHooks ?? false;
  const maxPostChars = dynamic?.maxPostChars ?? 3000;
  const companyTerms = (dynamic?.companyNames?.length ? dynamic.companyNames : ["meshdefend"]).filter((s) => s.trim().length >= 2);
  const experienceBlockPattern = new RegExp(
    `(?:${companyTerms.map(escapeRegexForQuality).join("|")}|customer|guarantee|\\d\\s*%|reduced|faster)`,
    "i",
  );
  const factById = new Map(facts.map((fact) => [fact.id, fact]));
  return drafts.map((draft) => {
    const audit = audits.find(({ variation }) => variation === draft.variation)!;
    const violations: Violation[] = [];
    const add = (line: string, reason: string, kind: string) => violations.push({ variation: draft.variation, line, reason, kind });
    const opening = draft.text.split(/\r?\n/u).find((line) => line.trim())?.trim() ?? draft.hook;
    if (!allowQuestionHooks && opening.includes("?")) add(opening, "The LinkedIn Post Writer requires a statement hook; move any question away from the opening.", "humanizer");
    if (/^(?:here(?:'s| is)\s+(?:what|how|the thing)\b|stop\b.{0,100}\bstart\b)/iu.test(opening)) {
      add(opening, "Replace this templated opener with a specific statement that earns attention.", "humanizer");
    }
    if (/\b(?:the result\?|plot twist:|here's what most people miss)\b/iu.test(draft.text)) {
      const match = draft.text.match(/\b(?:the result\?|plot twist:|here's what most people miss)\b/iu)?.[0] ?? draft.hook;
      add(match, "Remove the reveal bridge and state the insight directly.", "humanizer");
    }
    const nonEmptyLines = draft.text.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
    const lastLine = nonEmptyLines.at(-1) ?? "";
    const statementEndingRequested = /\b(?:no (?:closing )?questions?|without (?:a )?question|avoid (?:ending with )?(?:a )?question|end with a statement|statement ending)\b/iu.test(prompt);
    const earlyQuestion = nonEmptyLines.slice(0, -1).find((line) => line.includes("?"));
    if (!allowQuestionHooks && earlyQuestion) add(earlyQuestion, "Keep questions for the close; the Post Writer structure uses a statement-led opening and a closing question.", "humanizer");
    if (requireClosingQuestion && !statementEndingRequested && !/\?\s*["')\]]*$/u.test(lastLine)) {
      add(lastLine || draft.hook, "Close with one specific, experience-anchored question that pays off the post, as the Post Writer workflow requires.", "humanizer");
    }
    if (/^(?:agree\??|thoughts\??|what do you think\??|share your thoughts\??|comment below\??)$/iu.test(lastLine)) {
      add(lastLine, "Replace this generic engagement prompt with a specific question tied to the post's idea.", "humanizer");
    }
    if (draft.text.length > maxPostChars) add(draft.hook, `LinkedIn post copy must stay within ${maxPostChars.toLocaleString()} characters.`, "character_limit");
    const coverageComplete = normalizeWhitespace(audit.segments.map(({ text }) => text).join(" ")) === normalizeWhitespace(draft.text);
    if (!coverageComplete) add(draft.hook, "The review did not cover the complete draft; it cannot be marked checked.", "audit_coverage");
    for (const dimension of editorialDimensions) {
      const judgement = audit.editorial_review[dimension];
      if (!judgement.passed) {
        const line = judgement.line || draft.hook;
        add(line, `${dimension.replaceAll("_"," ")}: ${judgement.rationale}`, "editorial");
        if (!judgement.line || !normalizeWhitespace(draft.text).includes(normalizeWhitespace(judgement.line))) {
          add(draft.hook,"Editorial correction must quote the actual weak passage.","audit_coverage");
        }
      }
    }
    let totalClaims = 0;
    let supportedClaims = 0;
    const segments=audit.segments.map((segment)=>({...segment}));
    for (const segment of segments) {
      if (segment.kind !== "fact" && segment.kind !== "mixed") continue;
      totalClaims++;
      const valid = segment.supported && segment.citations.length > 0 && segment.citations.every(({ fact_id, quote }) => {
        const fact = factById.get(fact_id);
        return fact && !(fact.label==="USER_APPROVED_EXPERIENCE" && (!/\b(?:I|my|we|our team)\b/i.test(segment.text) || experienceBlockPattern.test(segment.text))) && normalizeWhitespace(quote).length >= 12 && normalizeWhitespace(fact.evidence).includes(normalizeWhitespace(quote));
      });
      segment.supported=Boolean(valid);
      if (valid) supportedClaims++;
      else add(segment.text, segment.supported ? "The reviewer did not supply an exact supporting quotation from the evidence field. This factual assertion still requires a valid citation." : segment.reason || "This factual claim lacks a supporting quotation from the supplied evidence.", "unsupported_claim");
    }
    const repeated=audit.repetition_match;
    if (repeated && (!normalizeWhitespace(draft.text).includes(normalizeWhitespace(repeated.draft_excerpt))
      || !history.some((text)=>normalizeWhitespace(text).includes(normalizeWhitespace(repeated.previous_excerpt))))) add(draft.hook,"The repetition review cited text that is not in this draft or its history.","audit_coverage");
    if (repeated && normalizeWhitespace(draft.text).includes(normalizeWhitespace(repeated.draft_excerpt))
      && history.some((text)=>normalizeWhitespace(text).includes(normalizeWhitespace(repeated.previous_excerpt)))) add(repeated.draft_excerpt,repeated.reason,"repetition");
    else if (history.some((text) => normalizeWords(text) === normalizeWords(draft.text)
      || (normalizeWords(draft.hook).length >= 20 && normalizeWords(text.split(/\r?\n/)[0]) === normalizeWords(draft.hook)))) {
      add(draft.hook, "This hook or argument repeats a previous original or approved post.", "repetition");
    }
    for (const item of audit.editorial_violations) add(item.line, item.reason, "editorial");
    for (const item of audit.tone_violations) add(item.line, item.reason, "tone");
    for (const item of audit.instruction_violations) add(item.line, item.reason, "instruction");
    for (const phrase of activeBanned) {
      if (phrase.trim() && ` ${normalizeWords(draft.text)} `.includes(` ${normalizeWords(phrase)} `)) add(phrase, `Banned phrase: ${phrase}.`, "banned_phrase");
    }
    const limit = wordLimit(prompt);
    const words = draft.text.trim().split(/\s+/u).length;
    if (limit !== null && words > limit) add(draft.hook, `The direction allows at most ${limit} words; this draft has ${words}.`, "word_limit");
    return { variation: draft.variation, totalClaims, supportedClaims, evidenceScore: totalClaims ? supportedClaims / totalClaims : null,
      coverageComplete, editorialReview:audit.editorial_review, passed: violations.length === 0, violations, segments };
  });
}

export function mergeDrafts(previous: Draft[], replacements: Draft[], requested: Draft["variation"][]) {
  if (replacements.length !== requested.length || new Set(replacements.map(({ variation }) => variation)).size !== requested.length
    || replacements.some(({ variation }) => !requested.includes(variation))) throw new Error("Writer returned an unexpected or missing variation.");
  const merged = new Map(previous.map((draft) => [draft.variation, draft]));
  for (const draft of replacements) merged.set(draft.variation, draft);
  const result = [...merged.values()].sort((a,b) => a.variation.localeCompare(b.variation));
  if (new Set(result.map(({ hook }) => normalizeWords(hook))).size !== result.length) throw new Error("Writer returned duplicate hooks.");
  return result;
}
