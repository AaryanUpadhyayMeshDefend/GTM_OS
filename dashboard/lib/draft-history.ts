export type DraftStatusFilter = "all" | "review" | "approved" | "rejected";
export type DraftReviewFields = {
  audited_text?:string|null; draft_text?:string;text?:string;
  evidence_score?: number | null;
  use_as_style?: boolean;
  audit_details?: { editorialReview?: Record<string,{passed:boolean;rationale:string;line:string}>; coverageComplete?: boolean; totalClaims?: number; segments?: Array<{text:string;kind:string;supported?:boolean;reason?:string;citations:Array<{fact_id:string;quote:string}>}> } | null;
  inferred_claims_warning?: { spans?: Array<{ variation: string; line: string; reason: string; kind: string }> } | null;
};

export function draftEvidenceLabel(draft: DraftReviewFields, legacyScore: number,currentText?:string) {
  if(currentText!==undefined && currentText!==(draft.audited_text??draft.text??draft.draft_text))return "Changes need a new evidence review";
  if (!draft.audit_details) return `Original run audit: ${legacyScore}%`;
  if (!draft.audit_details.coverageComplete) return "Evidence review incomplete";
  return draft.evidence_score === null ? "No factual claims to score" : `Evidence support: ${draft.evidence_score}%`;
}

export function matchesDraftStatus(status: string, filter: DraftStatusFilter) {
  return filter === "all" || (filter === "review" ? status === "pending_review" || status === "flagged_warning" : status === filter);
}

export function orderDraftVariations<T extends { variation: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => a.variation.localeCompare(b.variation));
}

export function draftCounts(items: Array<{ status: string }>) {
  return {
    review: items.filter((item) => matchesDraftStatus(item.status, "review")).length,
    approved: items.filter((item) => item.status === "approved").length,
    rejected: items.filter((item) => item.status === "rejected").length,
  };
}
