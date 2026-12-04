import test from "node:test";
import assert from "node:assert/strict";
import {
  NOTE_TEMPLATES,
  extractHeadingsOutline,
  markdownToTipTapDoc,
  tipTapDocToMarkdown,
} from "./personal-notes-utils";

test("tipTapDocToMarkdown serializes headings, highlights, checklists, callouts, and tables cleanly", () => {
  const doc = {
    type: "doc",
    content: [
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Meeting Recap" }] },
      {
        type: "paragraph",
        content: [
          { type: "text", text: "Confirmed ", },
          { type: "text", text: "Q1 timeline", marks: [{ type: "bold" }, { type: "highlight", attrs: { color: "#fef08a" } }] },
          { type: "text", text: "." },
        ],
      },
      {
        type: "taskList",
        content: [
          { type: "taskItem", attrs: { checked: true }, content: [{ type: "paragraph", content: [{ type: "text", text: "Send NDA" }] }] },
          { type: "taskItem", attrs: { checked: false }, content: [{ type: "paragraph", content: [{ type: "text", text: "Share SOC brief" }] }] },
        ],
      },
      {
        type: "calloutBlock",
        attrs: { tone: "tip" },
        content: [{ type: "paragraph", content: [{ type: "text", text: "Follow up Tuesday." }] }],
      },
      {
        type: "table",
        content: [
          {
            type: "tableRow",
            content: [
              { type: "tableHeader", content: [{ type: "paragraph", content: [{ type: "text", text: "Owner" }] }] },
              { type: "tableHeader", content: [{ type: "paragraph", content: [{ type: "text", text: "Action" }] }] },
            ],
          },
          {
            type: "tableRow",
            content: [
              { type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "Aaryan" }] }] },
              { type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "Demo" }] }] },
            ],
          },
        ],
      },
    ],
  };

  const md = tipTapDocToMarkdown(doc, "Acme CISO Sync");
  assert.ok(md.includes("# Acme CISO Sync"));
  assert.ok(md.includes("## Meeting Recap"));
  assert.ok(md.includes("==**Q1 timeline**==") || md.includes("**==Q1 timeline==**"));
  assert.ok(md.includes("- [x] Send NDA"));
  assert.ok(md.includes("- [ ] Share SOC brief"));
  assert.ok(md.includes("> [!TIP]\n> Follow up Tuesday."));
  assert.ok(md.includes("| Owner | Action |\n| --- | --- |\n| Aaryan | Demo |"));
});

test("extractHeadingsOutline returns ordered H1-H3 headings and templates validate cleanly", () => {
  const headings = extractHeadingsOutline(NOTE_TEMPLATES[0]!.doc);
  assert.deepEqual(
    headings.map((h) => ({ level: h.level, text: h.text })),
    [
      { level: 2, text: "Account Context" },
      { level: 2, text: "Questions to Ask" },
      { level: 2, text: "Next Steps" },
    ],
  );
  assert.equal(NOTE_TEMPLATES.length, 4);
});

test("markdownToTipTapDoc parses rich Markdown blocks and round-trips cleanly with tipTapDocToMarkdown", () => {
  const sourceMd = [
    "## Executive Summary",
    "",
    "Key point with **bold insight** and [reference](https://meshdefend.ai).",
    "",
    "> [!TIP]",
    "> Validate recovery timing first.",
    "",
    "- [x] Verify backup hashes",
    "- [ ] Confirm failover SLA",
    "",
    "| Control | Owner |",
    "| --- | --- |",
    "| MFA | SecOps |",
  ].join("\n");

  const doc = markdownToTipTapDoc(sourceMd);
  assert.equal(doc.type, "doc");
  const roundTripped = tipTapDocToMarkdown(doc);
  assert.ok(roundTripped.includes("## Executive Summary"));
  assert.ok(roundTripped.includes("**bold insight**"));
  assert.ok(roundTripped.includes("[reference](https://meshdefend.ai)"));
  assert.ok(roundTripped.includes("> [!TIP]"));
  assert.ok(roundTripped.includes("- [x] Verify backup hashes"));
  assert.ok(roundTripped.includes("| Control | Owner |"));
});
