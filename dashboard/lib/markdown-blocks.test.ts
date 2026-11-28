import test from "node:test";
import assert from "node:assert/strict";
import { parseInlineTokens, parseMarkdownBlocks } from "./markdown-blocks.js";

test("parseMarkdownBlocks parses headings, standalone bold headers, spaced bullets, and reference badges cleanly", () => {
  const sample = `**Professional Background & Leadership**
*   **Current Role:** She is the **CEO of RSAC** (Reference 6, 7).
*   **Previous Roles:** Served as **Director of CISA** and on the **National Security Council** (Reference 15).

### Key Themes in Her Discourse
1. **AI & Cybersecurity:** Speed of change and governance.
2. **Vendor Accountability:** Demanding more from vendors.`;

  const blocks = parseMarkdownBlocks(sample);
  assert.equal(blocks[0]?.type, "heading");
  assert.equal(blocks[0]?.type === "heading" && blocks[0].text, "Professional Background & Leadership");
  assert.equal(blocks[1]?.type, "ul");
  assert.equal(blocks[1]?.type === "ul" && blocks[1].items.length, 2);
  assert.equal(blocks[2]?.type, "heading");
  assert.equal(blocks[3]?.type, "ol");

  const inline = parseInlineTokens("She is the **CEO of RSAC** (Reference 6, 7).");
  assert.ok(inline.some((t) => t.type === "bold" && t.text === "CEO of RSAC"));
  assert.ok(inline.some((t) => t.type === "ref" && t.label === "Reference 6, 7"));
});

test("parseInlineTokens rejects unsafe javascript links", () => {
  const unsafe = parseInlineTokens("[click](javascript:alert(1)) and [safe](https://example.com)");
  assert.ok(!unsafe.some((t) => t.type === "link" && t.url.startsWith("javascript:")));
  assert.ok(unsafe.some((t) => t.type === "link" && t.url === "https://example.com"));
});
