import test from "node:test";
import assert from "node:assert/strict";
import {
  createTextHistory,
  pushTextEdit,
  redoTextHistory,
  undoTextHistory,
} from "./text-history.js";

test("text history coalesces rapid typing bursts and separates discrete pauses or actions", () => {
  let state = createTextHistory("Hello");

  // Rapid keystrokes within 750ms coalesce into one typing chunk once started
  state = pushTextEdit(state, "Hello w", { now: 1000 });
  state = pushTextEdit(state, "Hello wo", { now: 1120 });
  state = pushTextEdit(state, "Hello wor", { now: 1240 });
  state = pushTextEdit(state, "Hello worl", { now: 1360 });
  state = pushTextEdit(state, "Hello world", { now: 1480 });
  assert.equal(state.past.length, 1);
  assert.equal(state.present, "Hello world");

  // Pause > 750ms creates a separate undo checkpoint
  state = pushTextEdit(state, "Hello world!", { now: 2600 });
  assert.equal(state.past.length, 2);

  // Programmatic toolbar action always pushes its own discrete step immediately
  state = pushTextEdit(state, "Hello world!\n\n• Bullet", { action: true, now: 2650 });
  assert.equal(state.past.length, 3);

  // Undo steps backwards cleanly through actions and typing chunks
  state = undoTextHistory(state);
  assert.equal(state.present, "Hello world!");
  state = undoTextHistory(state);
  assert.equal(state.present, "Hello world");
  state = undoTextHistory(state);
  assert.equal(state.present, "Hello");
  assert.equal(state.past.length, 0);

  // Redo steps forward cleanly
  state = redoTextHistory(state);
  assert.equal(state.present, "Hello world");
  state = redoTextHistory(state);
  assert.equal(state.present, "Hello world!");

  // New edit after undo clears redo stack
  state = pushTextEdit(state, "Hello world?", { action: true, now: 3000 });
  assert.deepEqual(state.future, []);
  assert.equal(state.present, "Hello world?");
});
