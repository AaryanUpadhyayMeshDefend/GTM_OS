export type NotePaperTone = "white" | "ivory" | "sage" | "midnight";
export type NotePaperRuling = "plain" | "ruled" | "dots";
export type NoteFontFamily = "sans" | "serif" | "mono";
export type NoteFontSize = "sm" | "md" | "lg";
export type NoteSheetWidth = "standard" | "wide";

export type NoteSummary = {
  id: string;
  title: string;
  excerpt: string;
  tags: string[];
  paperTone: NotePaperTone;
  paperRuling: NotePaperRuling;
  fontFamily: NoteFontFamily;
  fontSize: NoteFontSize;
  sheetWidth: NoteSheetWidth;
  isPinned: boolean;
  wordCount: number;
  isTrashed: boolean;
  trashedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type NoteDetail = NoteSummary & {
  contentJson: Record<string, unknown>;
  contentText: string;
};

export type OutlineHeading = {
  index: number;
  level: 1 | 2 | 3;
  text: string;
};

export const EMPTY_TIPTAP_DOC: Record<string, unknown> = {
  type: "doc",
  content: [{ type: "paragraph" }],
};

export type NoteTemplateSpec = {
  id: string;
  label: string;
  title: string;
  tags: string[];
  doc: Record<string, unknown>;
};

export const NOTE_TEMPLATES: NoteTemplateSpec[] = [
  {
    id: "call_prep",
    label: "Call Prep",
    title: "Prospect Call Prep",
    tags: ["calls"],
    doc: {
      type: "doc",
      content: [
        {
          type: "calloutBlock",
          attrs: { tone: "note" },
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: "Goal: Confirm pain points, decision timeline, and next step." }],
            },
          ],
        },
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Account Context" }] },
        {
          type: "bulletList",
          content: [
            { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "Trigger signal: " }] }] },
            { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "Key stakeholders: " }] }] },
          ],
        },
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Questions to Ask" }] },
        {
          type: "taskList",
          content: [
            { type: "taskItem", attrs: { checked: false }, content: [{ type: "paragraph", content: [{ type: "text", text: "What triggered evaluating this right now?" }] }] },
            { type: "taskItem", attrs: { checked: false }, content: [{ type: "paragraph", content: [{ type: "text", text: "Who owns final budget & security sign-off?" }] }] },
          ],
        },
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Next Steps" }] },
        { type: "paragraph" },
      ],
    },
  },
  {
    id: "meeting_log",
    label: "Meeting Log",
    title: "Meeting Notes",
    tags: ["meetings"],
    doc: {
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Key Takeaways" }] },
        { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph" }] }] },
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Decisions" }] },
        { type: "blockquote", content: [{ type: "paragraph", content: [{ type: "text", text: "Agreed next milestone..." }] }] },
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Action Items" }] },
        {
          type: "taskList",
          content: [
            { type: "taskItem", attrs: { checked: false }, content: [{ type: "paragraph", content: [{ type: "text", text: "Send recap & follow-up timeline" }] }] },
          ],
        },
      ],
    },
  },
  {
    id: "account_research",
    label: "Account Research",
    title: "Account Dossier",
    tags: ["research"],
    doc: {
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Security & Tech Stack" }] },
        {
          type: "table",
          content: [
            {
              type: "tableRow",
              content: [
                { type: "tableHeader", content: [{ type: "paragraph", content: [{ type: "text", text: "Signal" }] }] },
                { type: "tableHeader", content: [{ type: "paragraph", content: [{ type: "text", text: "Detail" }] }] },
                { type: "tableHeader", content: [{ type: "paragraph", content: [{ type: "text", text: "Angle" }] }] },
              ],
            },
            {
              type: "tableRow",
              content: [
                { type: "tableCell", content: [{ type: "paragraph" }] },
                { type: "tableCell", content: [{ type: "paragraph" }] },
                { type: "tableCell", content: [{ type: "paragraph" }] },
              ],
            },
          ],
        },
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Outreach Hook" }] },
        { type: "paragraph" },
      ],
    },
  },
  {
    id: "daily_dump",
    label: "Daily Brain Dump",
    title: "Daily Scratchpad",
    tags: ["daily"],
    doc: {
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Top 3 Priorities Today" }] },
        {
          type: "taskList",
          content: [
            { type: "taskItem", attrs: { checked: false }, content: [{ type: "paragraph" }] },
            { type: "taskItem", attrs: { checked: false }, content: [{ type: "paragraph" }] },
            { type: "taskItem", attrs: { checked: false }, content: [{ type: "paragraph" }] },
          ],
        },
        { type: "horizontalRule" },
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Freewriting & Ideas" }] },
        { type: "paragraph" },
      ],
    },
  },
];

type JsonNode = {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
  content?: JsonNode[];
};

function renderInlineMarkdown(nodes: JsonNode[] | undefined): string {
  if (!nodes) return "";
  return nodes
    .map((node) => {
      if (node.type === "hardBreak") return "  \n";
      if (node.type === "image") {
        const alt = String(node.attrs?.alt ?? "image");
        const src = String(node.attrs?.src ?? "");
        return src ? `![${alt}](${src})` : "";
      }
      let out = node.text ?? "";
      if (!out) return "";
      for (const mark of node.marks ?? []) {
        if (mark.type === "code") out = `\`${out}\``;
        else if (mark.type === "bold") out = `**${out}**`;
        else if (mark.type === "italic") out = `*${out}*`;
        else if (mark.type === "strike") out = `~~${out}~~`;
        else if (mark.type === "underline") out = `<u>${out}</u>`;
        else if (mark.type === "highlight") out = `==${out}==`;
        else if (mark.type === "link" && mark.attrs?.href) {
          out = `[${out}](${String(mark.attrs.href)})`;
        }
      }
      return out;
    })
    .join("");
}

function renderQuotedBlocks(nodes: JsonNode[] | undefined): string {
  if (!nodes || nodes.length === 0) return "> ";
  const raw = nodes.map(renderBlockMarkdown).join("").trim();
  if (!raw) return "> ";
  return raw
    .split("\n")
    .map((line) => (line.trim() ? `> ${line}` : ">"))
    .join("\n");
}

function renderListNodeMarkdown(node: JsonNode, ordered: boolean, indent = 0): string {
  const pad = "  ".repeat(indent);
  const start = Math.max(1, Number(node.attrs?.start ?? 1));
  const items = (node.content ?? []).map((li, idx) => {
    const marker = ordered ? `${start + idx}. ` : "- ";
    const childNodes = li.content ?? [];
    const lines: string[] = [];
    for (const child of childNodes) {
      if (child.type === "bulletList") {
        lines.push(renderListNodeMarkdown(child, false, indent + 1).trimEnd());
      } else if (child.type === "orderedList") {
        lines.push(renderListNodeMarkdown(child, true, indent + 1).trimEnd());
      } else {
        const txt = renderBlockMarkdown(child).trim();
        if (txt) {
          lines.push(
            txt
              .split("\n")
              .map((l, lIdx) => (lines.length === 0 && lIdx === 0 ? `${pad}${marker}${l}` : `${pad}  ${l}`))
              .join("\n"),
          );
        }
      }
    }
    if (lines.length === 0) return `${pad}${marker}`;
    return lines.join("\n");
  });
  return `${items.join("\n")}\n\n`;
}

function renderBlockMarkdown(node: JsonNode): string {
  switch (node.type) {
    case "heading": {
      const level = Math.max(1, Math.min(3, Number(node.attrs?.level ?? 1)));
      return `${"#".repeat(level)} ${renderInlineMarkdown(node.content)}\n\n`;
    }
    case "paragraph":
      return `${renderInlineMarkdown(node.content)}\n\n`;
    case "blockquote":
      return `${renderQuotedBlocks(node.content)}\n\n`;
    case "calloutBlock": {
      const tone = String(node.attrs?.tone ?? "note").toUpperCase();
      return `> [!${tone}]\n${renderQuotedBlocks(node.content)}\n\n`;
    }
    case "codeBlock": {
      const lang = String(node.attrs?.language ?? "");
      const code = (node.content ?? []).map((n) => n.text ?? "").join("");
      return `\`\`\`${lang}\n${code}\n\`\`\`\n\n`;
    }
    case "horizontalRule":
      return `---\n\n`;
    case "bulletList":
      return renderListNodeMarkdown(node, false, 0);
    case "orderedList":
      return renderListNodeMarkdown(node, true, 0);
    case "taskList":
      return `${(node.content ?? [])
        .map((ti) => {
          const checked = Boolean(ti.attrs?.checked);
          const body = (ti.content ?? []).map(renderBlockMarkdown).join("").trim().replace(/\n+/g, " ");
          return `- [${checked ? "x" : " "}] ${body}`;
        })
        .join("\n")}\n\n`;
    case "table": {
      const rows = (node.content ?? []).filter((r) => r.type === "tableRow");
      if (rows.length === 0) return "";
      const mdRows = rows.map((row) =>
        (row.content ?? []).map((cell) =>
          (cell.content ?? []).map(renderBlockMarkdown).join(" ").replace(/\s+/g, " ").trim(),
        ),
      );
      const colCount = Math.max(...mdRows.map((r) => r.length), 1);
      const pad = (r: string[]) =>
        `| ${Array.from({ length: colCount }, (_, i) => r[i] ?? "").join(" | ")} |`;
      const header = pad(mdRows[0]!);
      const sep = `| ${Array.from({ length: colCount }, () => "---").join(" | ")} |`;
      const body = mdRows.slice(1).map(pad).join("\n");
      return `${header}\n${sep}${body ? `\n${body}` : ""}\n\n`;
    }
    case "image": {
      const alt = String(node.attrs?.alt ?? "image");
      const src = String(node.attrs?.src ?? "");
      return src ? `![${alt}](${src})\n\n` : "";
    }
    default:
      if (node.content) {
        return `${node.content.map(renderBlockMarkdown).join("")}`;
      }
      return "";
  }
}

export function tipTapDocToMarkdown(doc: Record<string, unknown>, title?: string): string {
  const root = doc as JsonNode;
  const body = (root.content ?? []).map(renderBlockMarkdown).join("").trim();
  const heading = title?.trim() ? `# ${title.trim()}\n\n` : "";
  return `${heading}${body}\n`.trim();
}

function parseInlineMarkdown(line: string): JsonNode[] {
  if (!line) return [];
  const nodes: JsonNode[] = [];
  const pattern =
    /(\[[^\]]+\]\([^)]+\)|`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|==[^=]+==|~~[^~]+~~|<u>[\s\S]*?<\/u>|\*[^*\s][^*]*?\*|(?<![\w])_[^_\s][^_]*?_(?![\w]))/g;
  let lastIndex = 0;

  for (const match of line.matchAll(pattern)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      nodes.push({ type: "text", text: line.slice(lastIndex, idx) });
    }
    const token = match[0];
    if (token.startsWith("[")) {
      const m = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (m) {
        nodes.push({
          type: "text",
          text: m[1]!,
          marks: [{ type: "link", attrs: { href: m[2]!.trim() } }],
        });
      } else {
        nodes.push({ type: "text", text: token });
      }
    } else if (token.startsWith("`")) {
      nodes.push({ type: "text", text: token.slice(1, -1), marks: [{ type: "code" }] });
    } else if (token.startsWith("**") || token.startsWith("__")) {
      nodes.push({ type: "text", text: token.slice(2, -2), marks: [{ type: "bold" }] });
    } else if (token.startsWith("==")) {
      nodes.push({
        type: "text",
        text: token.slice(2, -2),
        marks: [{ type: "highlight", attrs: { color: "#fef08a" } }],
      });
    } else if (token.startsWith("~~")) {
      nodes.push({ type: "text", text: token.slice(2, -2), marks: [{ type: "strike" }] });
    } else if (token.startsWith("<u>")) {
      nodes.push({ type: "text", text: token.slice(3, -4), marks: [{ type: "underline" }] });
    } else {
      nodes.push({ type: "text", text: token.slice(1, -1), marks: [{ type: "italic" }] });
    }
    lastIndex = idx + token.length;
  }

  if (lastIndex < line.length) {
    nodes.push({ type: "text", text: line.slice(lastIndex) });
  }
  return nodes;
}

function makeParagraphNode(text: string): JsonNode {
  const inline = parseInlineMarkdown(text);
  return inline.length > 0 ? { type: "paragraph", content: inline } : { type: "paragraph" };
}

function splitTableCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

export function markdownToTipTapDoc(markdown: string): Record<string, unknown> {
  const normalized = String(markdown || "").replace(/\r\n/g, "\n").trim();
  if (!normalized) return EMPTY_TIPTAP_DOC;

  const lines = normalized.split("\n");
  const blocks: JsonNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trim().startsWith("```")) {
        codeLines.push(lines[i]!);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({
        type: "codeBlock",
        ...(lang ? { attrs: { language: lang } } : {}),
        ...(codeLines.length > 0 ? { content: [{ type: "text", text: codeLines.join("\n") }] } : {}),
      });
      continue;
    }

    // Divider
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: "horizontalRule" });
      i++;
      continue;
    }

    // Standalone image ![alt](url) or HTML <img src="..." ...>
    const imgMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/);
    const htmlImgMatch = !imgMatch
      ? trimmed.match(/^<img\s+[^>]*src=["']([^"']+)["'][^>]*\/?>$/i)
      : null;
    if (imgMatch || htmlImgMatch) {
      const altMatch = htmlImgMatch ? trimmed.match(/alt=["']([^"']*)["']/i) : null;
      blocks.push({
        type: "image",
        attrs: {
          src: imgMatch ? imgMatch[2]!.trim() : htmlImgMatch![1]!.trim(),
          alt: imgMatch ? imgMatch[1]!.trim() || "image" : altMatch?.[1]?.trim() || "image",
        },
      });
      i++;
      continue;
    }

    // Headings # .. ###
    const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      const level = Math.min(3, hMatch[1]!.length) as 1 | 2 | 3;
      const inline = parseInlineMarkdown(hMatch[2]!.trim());
      blocks.push({
        type: "heading",
        attrs: { level },
        ...(inline.length > 0 ? { content: inline } : {}),
      });
      i++;
      continue;
    }

    // Markdown table
    if (
      trimmed.startsWith("|") &&
      i + 1 < lines.length &&
      /^\s*\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(lines[i + 1]!)
    ) {
      const headerCells = splitTableCells(trimmed);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i]!.trim().startsWith("|")) {
        bodyRows.push(splitTableCells(lines[i]!));
        i++;
      }
      const colCount = Math.max(headerCells.length, ...bodyRows.map((r) => r.length), 1);
      const makeRow = (cells: string[], header: boolean): JsonNode => ({
        type: "tableRow",
        content: Array.from({ length: colCount }, (_, idx) => ({
          type: header ? "tableHeader" : "tableCell",
          content: [makeParagraphNode(cells[idx] ?? "")],
        })),
      });
      blocks.push({
        type: "table",
        content: [makeRow(headerCells, true), ...bodyRows.map((r) => makeRow(r, false))],
      });
      continue;
    }

    // Blockquote / Callout
    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i]!.trim().startsWith(">")) {
        quoteLines.push(lines[i]!.trim().replace(/^>\s?/, ""));
        i++;
      }
      const firstToneMatch = quoteLines[0]?.match(/^\[!(NOTE|TIP|IDEA|WARN|WARNING)\]$/i);
      if (firstToneMatch) {
        const rawTone = firstToneMatch[1]!.toLowerCase();
        const tone = rawTone === "warning" ? "warn" : rawTone;
        const innerLines = quoteLines.slice(1).filter((l, idx, arr) => l || (idx > 0 && idx < arr.length - 1));
        blocks.push({
          type: "calloutBlock",
          attrs: { tone },
          content: innerLines.length > 0 ? innerLines.map(makeParagraphNode) : [{ type: "paragraph" }],
        });
      } else {
        const innerLines = quoteLines.filter(Boolean);
        blocks.push({
          type: "blockquote",
          content: innerLines.length > 0 ? innerLines.map(makeParagraphNode) : [{ type: "paragraph" }],
        });
      }
      continue;
    }

    // Task checklist (- [ ] / - [x])
    if (/^[-*]\s+\[[ xX]\]\s+/.test(trimmed)) {
      const items: JsonNode[] = [];
      while (i < lines.length && /^[-*]\s+\[[ xX]\]\s+/.test(lines[i]!.trim())) {
        const m = lines[i]!.trim().match(/^[-*]\s+\[([ xX])\]\s+(.*)$/);
        items.push({
          type: "taskItem",
          attrs: { checked: (m?.[1] ?? " ").toLowerCase() === "x" },
          content: [makeParagraphNode(m?.[2] ?? "")],
        });
        i++;
      }
      blocks.push({ type: "taskList", content: items });
      continue;
    }

    // Bullet list
    if (/^[-*+•]\s+/.test(trimmed)) {
      const items: JsonNode[] = [];
      while (i < lines.length && /^[-*+•]\s+/.test(lines[i]!.trim())) {
        const text = lines[i]!.trim().replace(/^[-*+•]\s+/, "");
        items.push({
          type: "listItem",
          content: [makeParagraphNode(text)],
        });
        i++;
      }
      blocks.push({ type: "bulletList", content: items });
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const firstMatch = trimmed.match(/^(\d+)\.\s+/);
      const startNum = firstMatch ? Math.max(1, Number(firstMatch[1])) : 1;
      const items: JsonNode[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i]!.trim())) {
        const text = lines[i]!.trim().replace(/^\d+\.\s+/, "");
        items.push({
          type: "listItem",
          content: [makeParagraphNode(text)],
        });
        i++;
      }
      blocks.push({
        type: "orderedList",
        ...(startNum !== 1 ? { attrs: { start: startNum } } : {}),
        content: items,
      });
      continue;
    }

    // Paragraph (gather wrapped lines until blank line or block starter)
    const paraLines: string[] = [trimmed];
    i++;
    while (i < lines.length) {
      const next = lines[i]!.trim();
      if (
        !next ||
        next.startsWith("```") ||
        next.startsWith(">") ||
        next.startsWith("|") ||
        /^(#{1,4}\s+|[-*+•]\s+|\d+\.\s+|-{3,}$|\*{3,}$|!\[)/.test(next)
      ) {
        break;
      }
      paraLines.push(next);
      i++;
    }
    blocks.push(makeParagraphNode(paraLines.join(" ")));
  }

  return blocks.length > 0 ? { type: "doc", content: blocks } : EMPTY_TIPTAP_DOC;
}

export function extractHeadingsOutline(doc: Record<string, unknown>): OutlineHeading[] {
  const root = doc as JsonNode;
  const out: OutlineHeading[] = [];
  let index = 0;

  function walk(nodes: JsonNode[] | undefined) {
    if (!nodes) return;
    for (const node of nodes) {
      if (node.type === "heading") {
        const level = Math.max(1, Math.min(3, Number(node.attrs?.level ?? 1))) as 1 | 2 | 3;
        const text = (node.content ?? []).map((c) => c.text ?? "").join("").trim();
        if (text) {
          out.push({ index, level, text });
        }
        index++;
      } else if (node.content) {
        walk(node.content);
      }
    }
  }

  walk(root.content);
  return out;
}

export async function compressImageFileToDataUrl(file: File): Promise<string> {
  const MAX_DIM = 1280;
  const rawUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("Could not read image."));
    reader.readAsDataURL(file);
  });

  if (file.type === "image/gif" || file.type === "image/svg+xml") {
    return rawUrl;
  }

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("Invalid image file."));
    el.src = rawUrl;
  });

  const scale = Math.min(1, MAX_DIM / Math.max(img.width || 1, img.height || 1));
  const width = Math.max(1, Math.round(img.width * scale));
  const height = Math.max(1, Math.round(img.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return rawUrl;
  ctx.drawImage(img, 0, 0, width, height);
  return canvas.toDataURL("image/webp", 0.82);
}

export function formatRelativeNoteTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  }
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
