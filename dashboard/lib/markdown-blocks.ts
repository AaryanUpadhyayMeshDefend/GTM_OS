export type MarkdownBlock =
  | { type: "heading"; level: 1 | 2 | 3 | 4; text: string }
  | { type: "paragraph"; text: string }
  | { type: "ul"; items: Array<{ text: string; indent: number }> }
  | { type: "ol"; start: number; items: string[] }
  | { type: "blockquote"; lines: string[] }
  | { type: "code"; lang: string; code: string }
  | { type: "table"; headers: string[]; rows: string[][] }
  | { type: "hr" };

export type InlineToken =
  | { type: "text"; text: string }
  | { type: "bold"; text: string }
  | { type: "italic"; text: string }
  | { type: "code"; text: string }
  | { type: "link"; label: string; url: string }
  | { type: "ref"; label: string };

const SAFE_URL_RE = /^(https?:\/\/|\/)/i;

export function isSafeMarkdownUrl(url: string): boolean {
  const clean = url.trim();
  return SAFE_URL_RE.test(clean);
}

/** Splits inline Markdown (`**bold**`, `*italic*`, `` `code` ``, `[label](url)`, and `(Reference 6, 7)`) cleanly without HTML injection. */
export function parseInlineTokens(input: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  const pattern =
    /(\*\*[^*\n]+\*\*|`[^`\n]+`|\[[^\]\n]+\]\([^)\n]+\)|\*[^*\s][^*\n]*?\*|\((?:Reference|References|Ref)\s+[\d,\s]+\))/gi;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(input)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: "text", text: input.slice(lastIndex, match.index) });
    }
    const raw = match[0];
    if (raw.startsWith("**") && raw.endsWith("**")) {
      tokens.push({ type: "bold", text: raw.slice(2, -2) });
    } else if (raw.startsWith("`") && raw.endsWith("`")) {
      tokens.push({ type: "code", text: raw.slice(1, -1) });
    } else if (raw.startsWith("[")) {
      const m = /^\[([^\]\n]+)\]\(([^)\n]+)\)$/.exec(raw);
      if (m && isSafeMarkdownUrl(m[2])) {
        tokens.push({ type: "link", label: m[1], url: m[2].trim() });
      } else {
        tokens.push({ type: "text", text: raw });
      }
    } else if (raw.startsWith("(")) {
      tokens.push({ type: "ref", label: raw.slice(1, -1).trim() });
    } else if (raw.startsWith("*") && raw.endsWith("*")) {
      tokens.push({ type: "italic", text: raw.slice(1, -1) });
    } else {
      tokens.push({ type: "text", text: raw });
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < input.length) {
    tokens.push({ type: "text", text: input.slice(lastIndex) });
  }
  return tokens;
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

/** Parses AI Markdown replies (headings, bold section headers, `*   ` or `-` bullets, ordered lists, quotes, tables, fenced code) into clean blocks. */
export function parseMarkdownBlocks(raw: string): MarkdownBlock[] {
  const normalized = raw.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  const lines = normalized.split("\n");
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: "code", lang, code: codeLines.join("\n") });
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: "hr" });
      i += 1;
      continue;
    }

    // ATX Headings (# .. ####)
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      blocks.push({
        type: "heading",
        level: headingMatch[1].length as 1 | 2 | 3 | 4,
        text: headingMatch[2].trim(),
      });
      i += 1;
      continue;
    }

    // Standalone bold line followed by a list/paragraph (common LLM section header pattern e.g. **Professional Background & Leadership**)
    const boldHeaderMatch = /^\*\*([^*\n]{3,90})\*\*:?$/.exec(trimmed);
    if (boldHeaderMatch) {
      const nextLine = lines[i + 1]?.trim() ?? "";
      if (!nextLine || /^([-*•]|\d+\.|#{1,4}|>)/.test(nextLine) || blocks.length > 0) {
        blocks.push({
          type: "heading",
          level: 3,
          text: boldHeaderMatch[1].trim(),
        });
        i += 1;
        continue;
      }
    }

    // Markdown table
    if (
      trimmed.includes("|") &&
      i + 1 < lines.length &&
      /^\s*\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/.test(lines[i + 1])
    ) {
      const headers = splitTableRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes("|") && lines[i].trim() !== "") {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      blocks.push({ type: "table", headers, rows });
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push({ type: "blockquote", lines: quoteLines });
      continue;
    }

    // Unordered list (`*   `, `* `, `- `, `• `)
    if (/^(\s*)([-*•])\s+(.+)$/.test(line)) {
      const items: Array<{ text: string; indent: number }> = [];
      while (i < lines.length) {
        const m = /^(\s*)([-*•])\s+(.+)$/.exec(lines[i]);
        if (!m) break;
        items.push({ indent: m[1].length >= 2 ? 1 : 0, text: m[3].trim() });
        i += 1;
      }
      blocks.push({ type: "ul", items });
      continue;
    }

    // Ordered list (`1. `, `2) `)
    const firstOlMatch = /^\s*(\d+)[.)]\s+(.+)$/.exec(line);
    if (firstOlMatch) {
      const start = Math.max(1, Number.parseInt(firstOlMatch[1], 10) || 1);
      const items: string[] = [];
      while (i < lines.length) {
        const m = /^\s*\d+[.)]\s+(.+)$/.exec(lines[i]);
        if (!m) break;
        items.push(m[1].trim());
        i += 1;
      }
      blocks.push({ type: "ol", start, items });
      continue;
    }

    // Paragraph (join contiguous plain text lines until next block element)
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i];
      const curTrim = cur.trim();
      if (
        !curTrim ||
        curTrim.startsWith("```") ||
        /^(#{1,4})\s+/.test(curTrim) ||
        /^\*\*([^*\n]{3,90})\*\*:?$/.test(curTrim) ||
        curTrim.startsWith(">") ||
        /^(\s*)([-*•])\s+/.test(cur) ||
        /^\s*\d+[.)]\s+/.test(cur) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(curTrim)
      ) {
        break;
      }
      paraLines.push(curTrim);
      i += 1;
    }
    if (paraLines.length > 0) {
      blocks.push({ type: "paragraph", text: paraLines.join(" ") });
    } else {
      i += 1;
    }
  }

  return blocks;
}
