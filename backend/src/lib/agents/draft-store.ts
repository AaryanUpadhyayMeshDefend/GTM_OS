import type { Pool } from "pg";
import type { SelectedSavedPost } from "./linkedin-graph.js";
import type { VariationAudit, VerifiedFact } from "./draft-quality.js";

type DraftRow = {
  run_id: string; source_post_urn: string | null; variation_index: number; draft_text: string; evidence_score: number;
  audit_details: VariationAudit; grounded_citations: VerifiedFact[]; inferred_claims_warning: unknown;
  status: string; owner_oid: string; author_profile_id?: string | null; source_urns: string[]; source_urls: string[]; audit_feedback: string;
  user_prompt: string; selected_context: SelectedSavedPost[];
};

export async function saveDraftBatch(pool: Pool, rows: DraftRow[]) {
  if (![1, 3].includes(rows.length) || new Set(rows.map(({ variation_index }) => variation_index)).size !== rows.length) throw new Error("A draft run must save one or three unique variations.");
  // One statement is atomic, including conflicts; a retry must never overwrite a human decision.
  await pool.query(
    `INSERT INTO generated_drafts (run_id,source_post_urn,variation_index,draft_text,evidence_score,audit_details,grounded_citations,
       inferred_claims_warning,status,owner_oid,author_profile_id,source_urns,source_urls,audit_feedback,user_prompt,selected_context)
     SELECT * FROM jsonb_to_recordset($1::jsonb) AS draft(run_id uuid,source_post_urn text,variation_index int,draft_text text,
       evidence_score float8,audit_details jsonb,grounded_citations jsonb,inferred_claims_warning jsonb,status text,owner_oid text,author_profile_id uuid,
       source_urns text[],source_urls text[],audit_feedback text,user_prompt text,selected_context jsonb)
     ON CONFLICT (run_id,variation_index) DO UPDATE SET draft_text=EXCLUDED.draft_text,evidence_score=EXCLUDED.evidence_score,
       audit_details=EXCLUDED.audit_details,grounded_citations=EXCLUDED.grounded_citations,inferred_claims_warning=EXCLUDED.inferred_claims_warning,
       status=EXCLUDED.status,author_profile_id=EXCLUDED.author_profile_id,source_urns=EXCLUDED.source_urns,source_urls=EXCLUDED.source_urls,audit_feedback=EXCLUDED.audit_feedback,
       user_prompt=EXCLUDED.user_prompt,selected_context=EXCLUDED.selected_context
     WHERE generated_drafts.owner_oid=EXCLUDED.owner_oid AND generated_drafts.status NOT IN ('approved','rejected')`,
    [JSON.stringify(rows.map((r) => ({ ...r, author_profile_id: r.author_profile_id ?? null })))],
  );
}
