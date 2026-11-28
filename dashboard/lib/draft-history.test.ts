import assert from "node:assert/strict";
import { test } from "node:test";
import { draftCounts, matchesDraftStatus, orderDraftVariations, draftEvidenceLabel } from "./draft-history.js";

test("a mixed review run keeps approved copy separate from pending variations", () => {
  const drafts = [{ variation: "C", status: "approved" }, { variation: "B", status: "flagged_warning" }, { variation: "A", status: "pending_review" }];
  assert.deepEqual(draftCounts(drafts), { review: 2, approved: 1, rejected: 0 });
  assert.deepEqual(orderDraftVariations(drafts).map((item) => item.variation), ["A", "B", "C"]);
  assert.equal(drafts[0].variation, "C");
  assert.deepEqual(drafts.filter((item) => matchesDraftStatus(item.status, "review")).map((item) => item.variation), ["B", "A"]);
  assert.equal(matchesDraftStatus("rejected", "review"), false);
  assert.equal(matchesDraftStatus("approved", "all"), true);
});

test("a variation uses its own review and never shows 100 percent for zero factual claims", () => {
  assert.equal(draftEvidenceLabel({evidence_score:null,audit_details:{coverageComplete:true,totalClaims:0}},100),"No factual claims to score");
  assert.equal(draftEvidenceLabel({evidence_score:50,audit_details:{coverageComplete:true,totalClaims:2}},100),"Evidence support: 50%");
  assert.equal(draftEvidenceLabel({audit_details:{coverageComplete:false}},100),"Evidence review incomplete");
});

test("editing a draft invalidates the displayed evidence score until that copy is reviewed",()=>{
  const draft={text:"Original",audited_text:"Reviewed edit",evidence_score:100,audit_details:{coverageComplete:true}};
  assert.equal(draftEvidenceLabel(draft,100,"New unsupported claim"),"Changes need a new evidence review");
  assert.equal(draftEvidenceLabel(draft,100,"Reviewed edit"),"Evidence support: 100%");
});
