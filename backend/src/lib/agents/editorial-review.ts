import { z } from "zod";

export const editorialDimensions = ["argument", "reader_gain", "development", "precision", "flow", "natural_voice", "audience_fit"] as const;
const judgement = z.object({ passed:z.boolean(), rationale:z.string().min(12).max(600), line:z.string().max(600) }).strict();
export const EditorialReviewSchema = z.object({
  argument:judgement,reader_gain:judgement,development:judgement,precision:judgement,
  flow:judgement,natural_voice:judgement,audience_fit:judgement,
}).strict();
export type EditorialReview = z.infer<typeof EditorialReviewSchema>;
