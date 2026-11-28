import assert from "node:assert/strict";
import test from "node:test";
import { founderAngles, formulaById, formulaCatalogForPlanner, hookFormulas } from "./linkedin-formulas.js";

test("Post Writer source library retains all 20 formulas and 10 founder angles", () => {
  assert.deepEqual(hookFormulas.map(({ id }) => id), Array.from({ length: 20 }, (_, index) => `F${index + 1}`));
  assert.deepEqual(founderAngles.map(({ id }) => id), Array.from({ length: 10 }, (_, index) => `A${index + 1}`));
  for (const formula of hookFormulas) {
    assert.ok(formula.skeleton.trim(), `${formula.id} should retain its full source skeleton`);
    assert.ok(formula.why.trim(), `${formula.id} should retain its source rationale`);
    assert.ok(formula.reachNote.trim(), `${formula.id} should retain its caveats`);
  }
  for (const angle of founderAngles) {
    assert.ok(angle.skeleton.trim(), `${angle.id} should retain its founder recipe`);
    assert.ok(angle.trap.trim(), `${angle.id} should retain its source warning`);
  }
  assert.deepEqual(founderAngles.find(({ id }) => id === "A10")?.formulaIds, ["F18", "F20"]);
  assert.ok(formulaById("F18").reachNote.includes("only contrast"));
});

test("planner receives formula choices and caveats without bloating its prompt with skeletons", () => {
  const catalog = formulaCatalogForPlanner();
  assert.equal(catalog.length, 20);
  assert.ok(catalog.every((formula) => formula.caution && formula.referenceKind));
  assert.ok(!("skeleton" in catalog[0]));
});
