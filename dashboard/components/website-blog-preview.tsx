"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { resolveWebsitePreviewUrl } from "@/components/website-media-field";
import {
  deriveExcerptFromMarkdown,
  estimateReadTimeMinutes,
  extractFirstMarkdownImageUrl,
  getDefaultWebsiteBlogCover,
  type WebsiteBlogLayoutTemplate,
  type WebsiteBlogPost,
} from "@/lib/website-cms-types";

export type WebsiteBlogPreviewProps = {
  slug?: string;
  title: string;
  markdown: string;
  excerpt?: string;
  category?: string;
  coverImageUrl?: string;
  coverImageAlt?: string;
  authorName?: string;
  authorRole?: string;
  authorAvatarUrl?: string;
  readTimeMinutes?: number;
  publishedLabel?: string;
  tags?: string[];
  layoutTemplate?: WebsiteBlogLayoutTemplate;
  showToc?: boolean;
  relatedPosts?: WebsiteBlogPost[];
};

type AlignMode = "left" | "center" | "right";
type HeadingItem = { id: string; level: 2 | 3; text: string };

const MD_THEME_VARS: React.CSSProperties = {
  backgroundColor: "#fefdfd",
  color: "#221f22",
  ["--md-bg" as string]: "#fefdfd",
  ["--md-ink" as string]: "#221f22",
  ["--md-muted" as string]: "#6b6568",
  ["--md-surface" as string]: "#f5f4f2",
  ["--md-border" as string]: "rgba(34, 31, 34, 0.1)",
  ["--md-orange" as string]: "#f2562d",
};

function sanitizePreviewHref(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "#";
  if (trimmed.startsWith("/") || trimmed.startsWith("#") || trimmed.startsWith("mailto:")) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
  } catch {
    return "#";
  }
  return "#";
}

function sanitizePreviewImage(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const compactData = trimmed.startsWith("data:") ? trimmed.replace(/\s+/g, "") : trimmed;
  if (/^data:image\/(png|jpeg|jpg|webp|gif|avif);base64,[A-Za-z0-9+/=]+$/i.test(compactData)) {
    return compactData;
  }
  if (/^\/images\/blog-[1-4]\.jpg$/i.test(trimmed)) return "";
  return resolveWebsitePreviewUrl(trimmed);
}

/** Strips Markdown syntax so TOC labels and anchor IDs match clean heading text identically to md-website-main. */
export function stripPreviewHeadingSyntax(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/<\/?u>/gi, "")
    .replace(/(`|\*\*|__|~~|==)/g, "")
    .replace(/(^|\s)_([^_]+)_(?=\s|$|[.,!?;:])/g, "$1$2")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function slugifyHeading(text: string): string {
  return (
    stripPreviewHeadingSyntax(text)
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, "")
      .trim()
      .replace(/\s+/g, "-") || "section"
  );
}

/** Extracts headings matching md-website-main's TOC generation (`#`, `##`, `###`). */
export function extractPreviewHeadings(markdown: string): HeadingItem[] {
  const seen = new Map<string, number>();
  const headings: HeadingItem[] = [];
  let inCodeFence = false;

  for (const rawLine of markdown.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith("```")) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;
    const match = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (!match) continue;
    const level: 2 | 3 = match[1]!.length >= 3 ? 3 : 2;
    const cleanText = stripPreviewHeadingSyntax(match[2]!.replace(/\s+#+$/, ""));
    if (!cleanText) continue;
    const baseId = slugifyHeading(cleanText);
    const count = (seen.get(baseId) ?? 0) + 1;
    seen.set(baseId, count);
    headings.push({ id: count === 1 ? baseId : `${baseId}-${count}`, level, text: cleanText });
  }
  return headings;
}

function renderInlineNodes(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const tokenRegex =
    /(\n|<br\s*\/?>|`[^`]+`|!\[[^\]]*\]\([^)]+\)|<img\s+[^>]*src=["'][^"']+["'][^>]*\/?>|\[(?:[^[\]]|\[[^\]]*\])*\]\([^)]+\)|<u>[\s\S]*?<\/u>|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|==[^=]+==|\*[^*\s][^*]*?\*|(?<![\w])_[^_\s][^_]*?_(?![\w])|https?:\/\/[^\s<)]+[^\s<.,;:!?)"'])/gi;
  let lastIndex = 0;
  let idx = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    const key = `${keyPrefix}-${idx++}`;

    if (token === "\n" || /^<br\s*\/?>$/i.test(token)) {
      nodes.push(<br key={key} />);
    } else if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code
          key={key}
          style={{
            fontFamily: '"JetBrains Mono", ui-monospace, monospace',
            fontSize: "0.88em",
            padding: "2px 6px",
            borderRadius: 3,
            backgroundColor: "#f5f4f2",
            border: "1px solid rgba(34, 31, 34, 0.1)",
          }}
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith("![")) {
      const imgMatch = token.match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/);
      if (imgMatch) {
        const src = sanitizePreviewImage(imgMatch[2]!);
        if (src) {
          nodes.push(
            <img
              key={key}
              src={src}
              alt={imgMatch[1] || "Embedded visual"}
              style={{
                maxWidth: "100%",
                height: "auto",
                display: "block",
                margin: "14px 0",
                border: "1px solid rgba(34, 31, 34, 0.1)",
              }}
            />,
          );
        }
      }
    } else if (/^<img\s+/i.test(token)) {
      const srcMatch = token.match(/src=["']([^"']+)["']/i);
      const altMatch = token.match(/alt=["']([^"']*)["']/i);
      const src = srcMatch ? sanitizePreviewImage(srcMatch[1]!) : "";
      if (src) {
        nodes.push(
          <img
            key={key}
            src={src}
            alt={altMatch?.[1] || "Embedded visual"}
            style={{
              maxWidth: "100%",
              height: "auto",
              display: "block",
              margin: "14px 0",
              border: "1px solid rgba(34, 31, 34, 0.1)",
            }}
          />,
        );
      }
    } else if (/^<u>/i.test(token) && /<\/u>$/i.test(token)) {
      nodes.push(
        <u key={key} style={{ textUnderlineOffset: "3px" }}>
          {renderInlineNodes(token.slice(3, -4), `${key}-u`)}
        </u>,
      );
    } else if (
      (token.startsWith("**") && token.endsWith("**")) ||
      (token.startsWith("__") && token.endsWith("__"))
    ) {
      nodes.push(
        <strong key={key} style={{ color: "#221f22", fontWeight: 600 }}>
          {renderInlineNodes(token.slice(2, -2), `${key}-b`)}
        </strong>,
      );
    } else if (token.startsWith("~~") && token.endsWith("~~")) {
      nodes.push(
        <del key={key} style={{ opacity: 0.7 }}>
          {renderInlineNodes(token.slice(2, -2), `${key}-s`)}
        </del>,
      );
    } else if (token.startsWith("==") && token.endsWith("==")) {
      nodes.push(
        <mark
          key={key}
          style={{
            backgroundColor: "rgba(244, 85, 50, 0.14)",
            color: "#221f22",
            padding: "1px 4px",
            borderRadius: 2,
          }}
        >
          {renderInlineNodes(token.slice(2, -2), `${key}-m`)}
        </mark>,
      );
    } else if (
      (token.startsWith("*") && token.endsWith("*")) ||
      (token.startsWith("_") && token.endsWith("_"))
    ) {
      nodes.push(<em key={key}>{renderInlineNodes(token.slice(1, -1), `${key}-i`)}</em>);
    } else if (token.startsWith("[")) {
      const linkMatch = token.match(/^\[((?:[^[\]]|\[[^\]]*\])*)\]\(([^)]+)\)$/);
      if (linkMatch) {
        const href = sanitizePreviewHref(linkMatch[2]!);
        nodes.push(
          <a
            key={key}
            href={href}
            target={href.startsWith("http") ? "_blank" : undefined}
            rel={href.startsWith("http") ? "noopener noreferrer" : undefined}
            style={{ color: "#f2562d", textDecoration: "underline", textUnderlineOffset: "3px" }}
          >
            {renderInlineNodes(linkMatch[1]!, `${key}-lnk`)}
          </a>,
        );
      } else {
        nodes.push(token);
      }
    } else if (/^https?:\/\//i.test(token)) {
      nodes.push(
        <a
          key={key}
          href={sanitizePreviewHref(token)}
          target="_blank"
          rel="noopener noreferrer"
          style={{
            color: "#f2562d",
            textDecoration: "underline",
            textUnderlineOffset: "3px",
            wordBreak: "break-word",
          }}
        >
          {token}
        </a>,
      );
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.replace(/\\\|/g, "|").trim());
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|")) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function isChecklistLine(trimmed: string): boolean {
  return /^[-*+]\s+\[[ xX]\]\s+/.test(trimmed);
}

function isBulletLine(trimmed: string): boolean {
  return /^[-*+•]\s+/.test(trimmed) && !isChecklistLine(trimmed);
}

function isOrderedLine(trimmed: string): boolean {
  return /^\d+\.\s+/.test(trimmed);
}

function isSpecialBlockStart(lines: string[], idx: number): boolean {
  const candidate = lines[idx]?.trim() ?? "";
  if (!candidate) return true;
  if (
    candidate.startsWith("```") ||
    candidate.startsWith(">") ||
    /^(#{1,4})\s+/.test(candidate) ||
    /^!\[[^\]]*\]\([^)]+\)$/.test(candidate) ||
    /^<img\s+[^>]*src=["'][^"']+["'][^>]*\/?>$/i.test(candidate) ||
    isChecklistLine(candidate) ||
    isBulletLine(candidate) ||
    isOrderedLine(candidate) ||
    /^(-{3,}|\*{3,}|_{3,})$/.test(candidate)
  ) {
    return true;
  }
  if (candidate.includes("|") && idx + 1 < lines.length && isTableSeparatorLine(lines[idx + 1]!)) {
    return true;
  }
  return false;
}

function parsePreviewBlocks(
  lines: string[],
  options: { headingCountMap?: Map<string, number>; depth?: number; keyPrefix?: string } = {},
): React.ReactNode[] {
  const blocks: React.ReactNode[] = [];
  const headingCountMap = options.headingCountMap ?? new Map<string, number>();
  const depth = options.depth ?? 0;
  const prefix = options.keyPrefix ?? "pv";
  let i = 0;
  let blockKey = 0;

  while (i < lines.length) {
    const rawLine = lines[i]!;
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i]!.trim().startsWith("```")) {
        codeLines.push(lines[i]!);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push(
        <div
          key={`${prefix}-code-${blockKey++}`}
          style={{
            margin: "24px 0",
            border: "1px solid rgba(34, 31, 34, 0.1)",
            backgroundColor: "#f5f4f2",
            overflowX: "auto",
          }}
        >
          {lang && (
            <div
              style={{
                padding: "6px 14px",
                borderBottom: "1px solid rgba(34, 31, 34, 0.1)",
                fontFamily: '"JetBrains Mono", ui-monospace, monospace',
                fontSize: 10,
                textTransform: "uppercase",
                letterSpacing: "0.08em",
                color: "#6b6568",
              }}
            >
              {lang}
            </div>
          )}
          <pre
            style={{
              margin: 0,
              padding: "16px 18px",
              fontFamily: '"JetBrains Mono", ui-monospace, monospace',
              fontSize: 13.5,
              lineHeight: 1.6,
              color: "#221f22",
            }}
          >
            <code>{codeLines.join("\n")}</code>
          </pre>
        </div>,
      );
      continue;
    }

    const soloImgMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/);
    const htmlImgMatch = !soloImgMatch
      ? trimmed.match(/^<img\s+[^>]*src=["']([^"']+)["'][^>]*\/?>$/i)
      : null;
    if (soloImgMatch || htmlImgMatch) {
      const rawUrl = soloImgMatch ? soloImgMatch[2]! : htmlImgMatch![1]!;
      const altMatch = htmlImgMatch ? trimmed.match(/alt=["']([^"']*)["']/i) : null;
      const altText = soloImgMatch ? soloImgMatch[1]! : altMatch?.[1] || "";
      const src = sanitizePreviewImage(rawUrl);
      if (src) {
        blocks.push(
          <figure key={`${prefix}-img-${blockKey++}`} style={{ margin: "26px 0" }}>
            <img
              src={src}
              alt={altText || "Embedded visual"}
              style={{
                maxWidth: "100%",
                height: "auto",
                display: "block",
                border: "1px solid rgba(34, 31, 34, 0.1)",
              }}
            />
            {altText && (
              <figcaption
                style={{
                  marginTop: 8,
                  fontSize: 12,
                  color: "#6b6568",
                  fontFamily: '"JetBrains Mono", ui-monospace, monospace',
                }}
              >
                {altText}
              </figcaption>
            )}
          </figure>,
        );
      }
      i += 1;
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push(
        <hr
          key={`${prefix}-hr-${blockKey++}`}
          style={{ border: 0, borderTop: "1px solid rgba(34, 31, 34, 0.1)", margin: "32px 0" }}
        />,
      );
      i += 1;
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1]!.length;
      const rawText = headingMatch[2]!.replace(/\s+#+$/, "").trim();
      const baseId = slugifyHeading(rawText);
      const count = (headingCountMap.get(baseId) ?? 0) + 1;
      headingCountMap.set(baseId, count);
      const id = count === 1 ? baseId : `${baseId}-${count}`;

      if (level <= 2) {
        blocks.push(
          <h2
            key={`${prefix}-h2-${blockKey++}`}
            id={`preview-${id}`}
            style={{
              fontSize: "clamp(24px, 2.4vw, 30px)",
              lineHeight: 1.2,
              letterSpacing: "-0.02em",
              fontWeight: 500,
              color: "#221f22",
              margin: "36px 0 14px",
              scrollMarginTop: 72,
            }}
          >
            {renderInlineNodes(rawText, id)}
          </h2>,
        );
      } else if (level === 3) {
        blocks.push(
          <h3
            key={`${prefix}-h3-${blockKey++}`}
            id={`preview-${id}`}
            style={{
              fontSize: "clamp(19px, 1.8vw, 22px)",
              lineHeight: 1.3,
              fontWeight: 600,
              color: "#221f22",
              margin: "26px 0 10px",
              scrollMarginTop: 72,
            }}
          >
            {renderInlineNodes(rawText, id)}
          </h3>,
        );
      } else {
        blocks.push(
          <h4
            key={`${prefix}-h4-${blockKey++}`}
            id={`preview-${id}`}
            style={{
              fontSize: 17,
              lineHeight: 1.35,
              fontWeight: 600,
              color: "#221f22",
              margin: "20px 0 8px",
              scrollMarginTop: 72,
            }}
          >
            {renderInlineNodes(rawText, id)}
          </h4>,
        );
      }
      i += 1;
      continue;
    }

    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i]!.trim().startsWith(">")) {
        quoteLines.push(lines[i]!.replace(/^\s*>\s?/, ""));
        i += 1;
      }
      const firstLine = quoteLines[0]?.trim() || "";
      const calloutMatch = firstLine.match(/^\[!(NOTE|TIP|WARN|IMPORTANT|IDEA)\]$/i);
      const calloutTone = calloutMatch ? calloutMatch[1]!.toUpperCase() : null;
      const innerLines = calloutTone ? quoteLines.slice(1) : quoteLines;
      const innerKey = `${prefix}-bq-${blockKey++}`;

      blocks.push(
        <blockquote
          key={innerKey}
          style={{
            margin: "24px 0",
            padding: "16px 20px",
            borderLeft: "3px solid #f2562d",
            backgroundColor: "#f5f4f2",
            color: "#221f22",
            fontSize: 16,
            lineHeight: 1.65,
          }}
        >
          {calloutTone && (
            <div
              style={{
                fontFamily: '"JetBrains Mono", ui-monospace, monospace',
                fontSize: 10.5,
                letterSpacing: "0.08em",
                color: "#f2562d",
                fontWeight: 600,
                marginBottom: 8,
              }}
            >
              [ {calloutTone} ]
            </div>
          )}
          <div className="website-preview-bq-body">
            {parsePreviewBlocks(innerLines, {
              headingCountMap,
              depth: depth + 1,
              keyPrefix: innerKey,
            })}
          </div>
        </blockquote>,
      );
      continue;
    }

    if (trimmed.includes("|") && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]!)) {
      const tableLines: string[] = [];
      let peek = i;
      while (peek < lines.length && lines[peek]!.trim().includes("|")) {
        tableLines.push(lines[peek]!);
        peek += 1;
      }
      const headers = splitTableRow(tableLines[0]!);
      const alignments: AlignMode[] = splitTableRow(tableLines[1]!).map((c) => {
        if (c.startsWith(":") && c.endsWith(":")) return "center";
        if (c.endsWith(":")) return "right";
        return "left";
      });
      const rows = tableLines.slice(2).map(splitTableRow);
      const tblKey = `${prefix}-tbl-${blockKey++}`;
      blocks.push(
        <div key={tblKey} style={{ margin: "24px 0", overflowX: "auto" }}>
          <table
            style={{
              width: "100%",
              borderCollapse: "collapse",
              border: "1px solid rgba(34, 31, 34, 0.1)",
              fontSize: 14.5,
            }}
          >
            <thead>
              <tr style={{ backgroundColor: "#f5f4f2" }}>
                {headers.map((h, hIdx) => (
                  <th
                    key={`th-${hIdx}`}
                    style={{
                      textAlign: alignments[hIdx] ?? "left",
                      padding: "10px 14px",
                      borderBottom: "1px solid rgba(34, 31, 34, 0.1)",
                      fontWeight: 600,
                      color: "#221f22",
                    }}
                  >
                    {renderInlineNodes(h, `${tblKey}-th-${hIdx}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, rIdx) => (
                <tr key={`tr-${rIdx}`}>
                  {r.map((cell, cIdx) => (
                    <td
                      key={`td-${rIdx}-${cIdx}`}
                      style={{
                        textAlign: alignments[cIdx] ?? "left",
                        padding: "10px 14px",
                        borderBottom: "1px solid rgba(34, 31, 34, 0.1)",
                        color: "#6b6568",
                      }}
                    >
                      {renderInlineNodes(cell, `${tblKey}-td-${rIdx}-${cIdx}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      i = peek;
      continue;
    }

    if (isChecklistLine(trimmed)) {
      const items: Array<{ checked: boolean; text: string }> = [];
      while (i < lines.length && isChecklistLine(lines[i]!.trim())) {
        const m = lines[i]!.trim().match(/^[-*+]\s+\[([ xX])\]\s+(.*)$/);
        if (!m) break;
        items.push({ checked: m[1]!.toLowerCase() === "x", text: m[2]! });
        i += 1;
      }
      const clKey = `${prefix}-cl-${blockKey++}`;
      blocks.push(
        <ul
          key={clKey}
          style={{
            margin: "16px 0 24px",
            paddingLeft: 4,
            listStyle: "none",
            display: "flex",
            flexDirection: "column",
            gap: 8,
            color: "#221f22",
            lineHeight: 1.7,
            fontSize: 17,
          }}
        >
          {items.map((item, idx) => (
            <li key={`cli-${idx}`} style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
              <span style={{ color: item.checked ? "#f2562d" : "#6b6568", fontWeight: 600 }}>
                {item.checked ? "☑" : "☐"}
              </span>
              <span>{renderInlineNodes(item.text, `${clKey}-${idx}`)}</span>
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    if (isBulletLine(trimmed) || isOrderedLine(trimmed)) {
      const ordered = isOrderedLine(trimmed);
      const baseIndent = rawLine.match(/^ */)?.[0].length ?? 0;
      const firstNumMatch = ordered ? trimmed.match(/^(\d+)\.\s+(.*)$/) : null;
      const startNum = firstNumMatch ? Math.max(1, Number(firstNumMatch[1])) : 1;

      const items: Array<{ text: string; subLines: string[] }> = [];
      while (i < lines.length) {
        const curRaw = lines[i]!;
        const curTrim = curRaw.trim();
        const curIndent = curRaw.match(/^ */)?.[0].length ?? 0;
        if (!curTrim) break;
        if (curIndent === baseIndent) {
          const matchesSame = ordered ? isOrderedLine(curTrim) : isBulletLine(curTrim);
          if (!matchesSame) break;
          const itemText = ordered
            ? curTrim.replace(/^\d+\.\s+/, "")
            : curTrim.replace(/^[-*+•]\s+/, "");
          items.push({ text: itemText, subLines: [] });
          i += 1;
          continue;
        }
        if (curIndent > baseIndent && items.length > 0) {
          items[items.length - 1]!.subLines.push(curRaw.slice(baseIndent + 2));
          i += 1;
          continue;
        }
        break;
      }

      const listKey = `${prefix}-${ordered ? "ol" : "ul"}-${blockKey++}`;
      const listStyle: React.CSSProperties = {
        margin: depth > 0 ? "8px 0 8px" : "16px 0 24px",
        paddingLeft: 26,
        listStyleType: ordered
          ? depth > 0
            ? "lower-alpha"
            : "decimal"
          : depth > 0
            ? "circle"
            : "disc",
        listStylePosition: "outside",
        color: "#221f22",
        lineHeight: 1.7,
        fontSize: 17,
      };

      const renderedItems = items.map((item, idx) => {
        const subBlocks: string[] = [];
        const extraText: string[] = [];
        for (const sub of item.subLines) {
          const st = sub.trim();
          if (isBulletLine(st) || isOrderedLine(st) || isChecklistLine(st) || subBlocks.length > 0) {
            subBlocks.push(sub);
          } else if (st) {
            extraText.push(st);
          }
        }
        const combinedLine = extraText.length > 0 ? `${item.text} ${extraText.join(" ")}` : item.text;
        return (
          <li key={`li-${idx}`} style={{ marginBottom: idx === items.length - 1 ? 0 : 8 }}>
            {renderInlineNodes(combinedLine, `${listKey}-${idx}`)}
            {subBlocks.length > 0 &&
              parsePreviewBlocks(subBlocks, {
                headingCountMap,
                depth: depth + 1,
                keyPrefix: `${listKey}-${idx}-sub`,
              })}
          </li>
        );
      });

      blocks.push(
        ordered ? (
          <ol key={listKey} start={startNum !== 1 ? startNum : undefined} style={listStyle}>
            {renderedItems}
          </ol>
        ) : (
          <ul key={listKey} style={listStyle}>
            {renderedItems}
          </ul>
        ),
      );
      continue;
    }

    const paraChunks: string[] = [];
    while (i < lines.length && !isSpecialBlockStart(lines, i)) {
      const currentRaw = lines[i]!;
      const hasHardBreak = / {2}$|\\$/.test(currentRaw);
      const cleanedLine = currentRaw.trim().replace(/\\$/, "");
      if (paraChunks.length === 0) {
        paraChunks.push(cleanedLine);
      } else {
        const prevBreak = paraChunks[paraChunks.length - 1]!.endsWith("\n");
        paraChunks[paraChunks.length - 1] = prevBreak
          ? `${paraChunks[paraChunks.length - 1]}${cleanedLine}`
          : `${paraChunks[paraChunks.length - 1]} ${cleanedLine}`;
      }
      if (hasHardBreak) {
        paraChunks[paraChunks.length - 1] = `${paraChunks[paraChunks.length - 1]}\n`;
      }
      i += 1;
    }

    const joined = paraChunks.join(" ").trim();
    if (joined) {
      const pKey = `${prefix}-p-${blockKey++}`;
      blocks.push(
        <p key={pKey} style={{ marginBottom: depth > 0 ? 12 : 22 }}>
          {renderInlineNodes(joined, pKey)}
        </p>,
      );
    } else {
      i += 1;
    }
  }

  return blocks;
}

function PreviewAuthorAvatar({ name, avatarUrl, size = 44 }: { name: string; avatarUrl?: string; size?: number }) {
  const [hasError, setHasError] = useState(false);
  const src = avatarUrl ? sanitizePreviewImage(avatarUrl) : "";

  useEffect(() => {
    setHasError(false);
  }, [src]);

  const initials = name
    .split(" ")
    .filter(Boolean)
    .map((n) => n[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: "50%",
        overflow: "hidden",
        backgroundColor: "rgba(242, 86, 45, 0.1)",
        border: "1px solid rgba(242, 86, 45, 0.22)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontFamily: 'var(--font-body), "Inter", sans-serif',
        fontWeight: 600,
        fontSize: Math.max(11, Math.round(size * 0.34)),
        color: "#d93a1a",
        flexShrink: 0,
      }}
    >
      {src && !hasError ? (
        <img
          src={src}
          alt={name}
          onError={() => setHasError(true)}
          style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
        />
      ) : (
        initials || "MD"
      )}
    </div>
  );
}

function PreviewCoverImage({
  src,
  fallbackSrc,
  alt,
  isSplit,
}: {
  src: string;
  fallbackSrc: string;
  alt: string;
  isSplit: boolean;
}) {
  const [primaryFailed, setPrimaryFailed] = useState(false);
  const [fallbackFailed, setFallbackFailed] = useState(false);

  useEffect(() => {
    setPrimaryFailed(false);
    setFallbackFailed(false);
  }, [src, fallbackSrc]);

  const activeSrc =
    src && !primaryFailed
      ? src
      : fallbackSrc && !fallbackFailed
        ? fallbackSrc
        : "";

  if (!activeSrc) return null;

  return (
    <div
      className={
        isSplit
          ? "website-pad-preview-cover website-pad-preview-cover--split"
          : "website-pad-preview-cover"
      }
    >
      <img
        src={activeSrc}
        alt={alt}
        onError={() => {
          if (activeSrc === src && !primaryFailed) {
            setPrimaryFailed(true);
          } else {
            setFallbackFailed(true);
          }
        }}
        style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
      />
    </div>
  );
}

/** Exact MeshDefend website blog preview isolated to the GTM Blog Pad. */
export function WebsiteBlogPreview({
  slug = "",
  title,
  markdown,
  excerpt,
  category = "Cyber Resilience",
  coverImageUrl = "",
  coverImageAlt,
  authorName = "Tejas Pandit",
  authorRole = "Co-Founder & CEO",
  authorAvatarUrl = "",
  readTimeMinutes,
  publishedLabel,
  tags = [],
  layoutTemplate = "editorial",
  showToc = false,
  relatedPosts = [],
}: WebsiteBlogPreviewProps) {
  const normalizedLayout: "editorial" | "split-hero" =
    layoutTemplate === "split-hero" ? "split-hero" : "editorial";
  const [previewLayout, setPreviewLayout] = useState<"editorial" | "split-hero">(normalizedLayout);
  const [previewShowToc, setPreviewShowToc] = useState<boolean>(
    Boolean(showToc) || layoutTemplate === "with-toc",
  );
  const relatedTrackRef = useRef<HTMLDivElement>(null);
  const [relatedScroll, setRelatedScroll] = useState({ canPrev: false, canNext: false });

  const relatedList = useMemo(() => relatedPosts.slice(0, 12), [relatedPosts]);
  const isRelatedCarousel = relatedList.length > 2;

  const updateRelatedScroll = useCallback(() => {
    const el = relatedTrackRef.current;
    if (!el || !isRelatedCarousel) {
      setRelatedScroll({ canPrev: false, canNext: false });
      return;
    }
    const max = el.scrollWidth - el.clientWidth;
    setRelatedScroll({ canPrev: el.scrollLeft > 4, canNext: max - el.scrollLeft > 4 });
  }, [isRelatedCarousel]);

  useEffect(() => {
    updateRelatedScroll();
    window.addEventListener("resize", updateRelatedScroll);
    return () => window.removeEventListener("resize", updateRelatedScroll);
  }, [relatedList.length, updateRelatedScroll]);

  const scrollRelatedBy = useCallback((dir: -1 | 1) => {
    const el = relatedTrackRef.current;
    if (!el) return;
    const firstCard = el.querySelector<HTMLElement>(".website-pad-preview-related-card");
    const gap = parseFloat(getComputedStyle(el).columnGap || getComputedStyle(el).gap || "24") || 24;
    const step = firstCard ? Math.round(firstCard.getBoundingClientRect().width + gap) : Math.max(240, Math.round(el.clientWidth * 0.45));
    el.scrollBy({ left: dir * step, behavior: "smooth" });
  }, []);

  useEffect(() => {
    setPreviewLayout(layoutTemplate === "split-hero" ? "split-hero" : "editorial");
  }, [layoutTemplate]);

  useEffect(() => {
    setPreviewShowToc(Boolean(showToc) || layoutTemplate === "with-toc");
  }, [layoutTemplate, showToc]);

  const cleanTitle = title.trim() || "Untitled Blog";
  const cleanExcerpt = (excerpt || "").trim() || deriveExcerptFromMarkdown(markdown);
  const mins = readTimeMinutes || estimateReadTimeMinutes(markdown);
  const dateText =
    publishedLabel ||
    new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  const roleLabel = /meshdefend/i.test(authorRole.trim())
    ? authorRole.trim()
    : `${authorRole.trim() || "Systems Architecture"} · MeshDefend`;

  const resolvedCover = coverImageUrl ? sanitizePreviewImage(coverImageUrl) : "";
  const fallbackPadImg = !resolvedCover ? sanitizePreviewImage(extractFirstMarkdownImageUrl(markdown)) : "";
  const primaryCover = resolvedCover || fallbackPadImg;
  const defaultCover = getDefaultWebsiteBlogCover(slug.trim() || cleanTitle);
  const isSplitHero = previewLayout === "split-hero";
  const isEditorial = !isSplitHero;

  const headings = useMemo(() => extractPreviewHeadings(markdown), [markdown]);
  const showTocPanel = previewShowToc;

  const renderedBody = useMemo(
    () => parsePreviewBlocks(markdown.split(/\r?\n/)),
    [markdown],
  );

  return (
    <div style={{ ...MD_THEME_VARS, containerType: "inline-size", containerName: "blogpad" }} className="min-h-full">
      <style>{`
        .website-pad-preview-prose {
          font-size: clamp(16px, 1.1vw, 17px);
          line-height: 1.75;
          color: #221f22;
          overflow-wrap: anywhere;
          width: auto;
          max-width: 100%;
        }
        .website-pad-preview-prose blockquote,
        .website-pad-preview-prose figure,
        .website-pad-preview-prose pre {
          overflow: hidden;
        }
        .website-pad-preview-prose ol { list-style: decimal; list-style-position: outside; padding-left: 1.65rem; }
        .website-pad-preview-prose ol ol { list-style: lower-alpha; }
        .website-pad-preview-prose ul { list-style: disc; list-style-position: outside; padding-left: 1.65rem; }
        .website-pad-preview-prose ul ul { list-style: circle; }
        .website-pad-preview-prose li::marker { color: #221f22; font-weight: 500; }
        .website-preview-bq-body > p:last-child { margin-bottom: 0 !important; }
        .website-pad-preview-container {
          width: min(1280px, calc(100% - 80px));
          margin: 0 auto;
          padding: 36px 0 64px;
        }
        .website-pad-preview-header-card {
          background: #ffffff;
          border: 1px solid rgba(34, 31, 34, 0.1);
          border-radius: 12px;
          padding: clamp(24px, 3.6vw, 44px);
          margin-bottom: 24px;
        }
        .website-pad-preview-header-card--editorial {
          text-align: center;
        }
        .website-pad-preview-split {
          display: grid;
          grid-template-columns: 1.08fr 1fr;
          gap: clamp(24px, 3.2vw, 42px);
          background: #f5f4f2;
          align-items: center;
        }
        .website-pad-preview-cover {
          border-radius: 10px;
          border: 1px solid rgba(34, 31, 34, 0.1);
          background: #f5f4f2;
          overflow: hidden;
          width: fit-content;
          max-width: 100%;
          margin-inline: auto;
          margin-top: 24px;
        }
        .website-pad-preview-cover img {
          max-width: 100%;
          width: auto;
          height: auto;
          max-height: 380px;
          display: block;
        }
        .website-pad-preview-cover--split {
          width: 100%;
          margin-inline: 0;
          margin-top: 0;
        }
        .website-pad-preview-cover--split img {
          width: 100%;
          height: auto;
          max-height: 460px;
          object-fit: contain;
        }
        .website-pad-preview-body-card {
          display: flow-root;
          background: #ffffff;
          border: 1px solid rgba(34, 31, 34, 0.1);
          border-radius: 12px;
          padding: clamp(22px, 3.6vw, 48px);
          margin-bottom: 36px;
          min-width: 0;
        }
        .website-pad-preview-toc--inline {
          float: right;
          width: clamp(230px, 27%, 290px);
          margin: 4px 0 22px 28px;
          border: 1px solid rgba(34, 31, 34, 0.1);
          border-radius: 10px;
          background: #f5f4f2;
          padding: 18px 20px;
          position: relative;
          z-index: 1;
        }
        .website-pad-preview-toc-mobile {
          display: none;
          margin-bottom: 20px;
          border: 1px solid rgba(34, 31, 34, 0.1);
          border-radius: 10px;
          background: #f5f4f2;
          padding: 14px 18px;
        }
        .website-pad-preview-toc-mobile__summary {
          display: flex;
          align-items: center;
          justify-content: space-between;
          cursor: pointer;
          list-style: none;
          font-size: 14px;
          font-weight: 600;
          color: #221f22;
        }
        .website-pad-preview-toc-mobile__summary::-webkit-details-marker { display: none; }
        .website-pad-preview-cta {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 24px 32px;
          flex-wrap: wrap;
          padding: clamp(24px, 3.4vw, 40px);
          border: 1px solid rgba(34, 31, 34, 0.1);
          border-radius: 12px;
          background: #f5f4f2;
          margin-top: 8px;
        }
        .website-pad-preview-related-grid {
          --preview-related-gap: clamp(20px, 2.2vw, 28px);
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: var(--preview-related-gap);
        }
        .website-pad-preview-related-track {
          --preview-related-gap: clamp(20px, 2.2vw, 28px);
          display: flex;
          gap: var(--preview-related-gap);
          overflow-x: auto;
          scroll-snap-type: x mandatory;
          scroll-behavior: smooth;
          scrollbar-width: none;
          padding: 4px 0 8px;
        }
        .website-pad-preview-related-track::-webkit-scrollbar { display: none; }
        .website-pad-preview-related-card {
          display: flex;
          flex-direction: column;
          min-width: 0;
          text-decoration: none;
        }
        .website-pad-preview-related-track .website-pad-preview-related-card {
          flex: 0 0 calc((100% - var(--preview-related-gap) * 2) / 3);
          scroll-snap-align: start;
        }
        @container blogpad (max-width: 1024px) {
          .website-pad-preview-related-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
          .website-pad-preview-related-track .website-pad-preview-related-card { flex: 0 0 calc((100% - var(--preview-related-gap)) / 2); }
        }
        @container blogpad (max-width: 860px) {
          .website-pad-preview-toc--inline { display: none; }
          .website-pad-preview-toc-mobile { display: block; }
        }
        @container blogpad (max-width: 768px) {
          .website-pad-preview-container { width: calc(100% - 40px); padding: 24px 0 44px; }
          .website-pad-preview-split { grid-template-columns: 1fr !important; gap: 20px; padding: 22px 20px; }
          .website-pad-preview-cta { padding: 24px 20px; gap: 16px; }
          .website-pad-preview-demo-btn { display: none !important; }
          .website-pad-preview-related-grid { grid-template-columns: 1fr !important; }
          .website-pad-preview-related-track .website-pad-preview-related-card { flex: 0 0 85%; }
        }
        @media (max-width: 1024px) {
          .website-pad-preview-related-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
          .website-pad-preview-related-track .website-pad-preview-related-card { flex: 0 0 calc((100% - var(--preview-related-gap)) / 2); }
        }
        @media (max-width: 860px) {
          .website-pad-preview-toc--inline { display: none; }
          .website-pad-preview-toc-mobile { display: block; }
        }
        @media (max-width: 768px) {
          .website-pad-preview-container { width: calc(100% - 40px); padding: 24px 0 44px; }
          .website-pad-preview-split { grid-template-columns: 1fr !important; gap: 20px; padding: 22px 20px; }
          .website-pad-preview-cta { padding: 24px 20px; gap: 16px; }
          .website-pad-preview-demo-btn { display: none !important; }
          .website-pad-preview-related-grid { grid-template-columns: 1fr !important; }
          .website-pad-preview-related-track .website-pad-preview-related-card { flex: 0 0 85%; }
        }
      `}</style>

      {/* Quick Layout & Independent TOC Preview Controls */}
      <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-black/10 bg-[#f5f4f2] px-5 py-2 text-[11px] text-[#221f22]">
        <span className="font-mono uppercase tracking-wider text-[#6b6568]">
          Live Website Preview · <strong className="text-[#221f22]">meshdefend.ai/resources/blog</strong>
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1">
            {(
              [
                { id: "editorial", label: "Editorial" },
                { id: "split-hero", label: "Split Hero" },
              ] as const
            ).map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => setPreviewLayout(tpl.id)}
                className={`cursor-pointer rounded px-2 py-0.5 text-[10.5px] font-medium transition ${
                  previewLayout === tpl.id
                    ? "bg-[#221f22] text-white"
                    : "border border-black/15 bg-white/80 text-[#221f22] hover:bg-white"
                }`}
              >
                {tpl.label}
              </button>
            ))}
          </div>
          <span className="text-black/20">|</span>
          <button
            type="button"
            onClick={() => setPreviewShowToc((v) => !v)}
            className={`cursor-pointer rounded px-2 py-0.5 text-[10.5px] font-medium transition ${
              previewShowToc
                ? "bg-[#f2562d] text-white"
                : "border border-black/15 bg-white/80 text-[#221f22] hover:bg-white"
            }`}
          >
            {previewShowToc ? "TOC: On" : "+ TOC"}
          </button>
        </div>
      </div>

      {/* Exact Blog Canvas (Aligned with Homepage Container & Redesigned Blog UI) */}
      <article className="website-pad-preview-container">
        <div style={{ marginBottom: 20 }}>
          <span
            style={{
              fontSize: 14,
              fontWeight: 500,
              color: "#6b6568",
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
            }}
          >
            <span aria-hidden="true">←</span>
            <span>Back to Blog</span>
          </span>
        </div>

        <header
          className={`website-pad-preview-header-card${
            isSplitHero
              ? " website-pad-preview-split"
              : isEditorial
                ? " website-pad-preview-header-card--editorial"
                : ""
          }`}
        >
          <div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: isEditorial ? "center" : "flex-start",
                gap: 8,
                marginBottom: 16,
                flexWrap: "wrap",
              }}
            >
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  padding: "4px 10px",
                  borderRadius: 999,
                  background: "rgba(242, 86, 45, 0.1)",
                  color: "#d93a1a",
                  fontSize: 12,
                  fontWeight: 500,
                  lineHeight: 1.2,
                }}
              >
                {category}
              </span>
              <span style={{ color: "rgba(34, 31, 34, 0.25)", fontSize: 13 }}>·</span>
              <span style={{ fontSize: 13, color: "#6b6568" }}>{dateText}</span>
              <span style={{ color: "rgba(34, 31, 34, 0.25)", fontSize: 13 }}>·</span>
              <span style={{ fontSize: 13, color: "#6b6568", textTransform: "lowercase" }}>
                {mins} min read
              </span>
            </div>

            <h1
              style={{
                fontSize: "clamp(26px, 3.6vw, 46px)",
                lineHeight: 1.1,
                letterSpacing: "-0.03em",
                color: "#221f22",
                margin: isEditorial ? "0 auto 16px" : "0 0 16px 0",
                maxWidth: isEditorial ? "78ch" : undefined,
                fontWeight: 500,
              }}
            >
              {cleanTitle}
            </h1>

            {cleanExcerpt && (
              <p
                style={{
                  fontSize: "clamp(15.5px, 1.25vw, 18px)",
                  lineHeight: 1.6,
                  color: "#6b6568",
                  margin: isEditorial ? "0 auto 24px" : "0 0 24px 0",
                  maxWidth: isEditorial ? "78ch" : "100%",
                }}
              >
                {cleanExcerpt}
              </p>
            )}

            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: isEditorial ? "center" : "flex-start",
                gap: 12,
                paddingTop: 20,
                borderTop: "1px solid rgba(34, 31, 34, 0.1)",
              }}
            >
              <PreviewAuthorAvatar
                name={authorName}
                avatarUrl={authorAvatarUrl}
                size={isSplitHero ? 40 : 44}
              />
              <div style={{ textAlign: "left" }}>
                <div style={{ fontSize: 14.5, color: "#221f22", fontWeight: 500, lineHeight: 1.3 }}>
                  {authorName}
                </div>
                <div style={{ fontSize: 13, color: "#6b6568", lineHeight: 1.35 }}>
                  {roleLabel}
                </div>
              </div>
            </div>
          </div>

          <PreviewCoverImage
            src={primaryCover}
            fallbackSrc={defaultCover}
            alt={coverImageAlt || cleanTitle}
            isSplit={isSplitHero}
          />
        </header>

        <div className="website-pad-preview-body-card">
          {showTocPanel && headings.length > 0 && (
            <details className="website-pad-preview-toc-mobile">
              <summary className="website-pad-preview-toc-mobile__summary">
                <span>On this page</span>
                <span aria-hidden="true">+</span>
              </summary>
              <nav style={{ marginTop: 10, paddingTop: 8, borderTop: "1px solid rgba(34, 31, 34, 0.1)" }}>
                {headings.map((h) => (
                  <a
                    key={`mobile-${h.id}`}
                    href={`#preview-${h.id}`}
                    style={{
                      display: "block",
                      padding: "7px 0",
                      paddingLeft: h.level === 3 ? 12 : 0,
                      fontSize: h.level === 3 ? 12.5 : 13,
                      lineHeight: 1.45,
                      color: "#6b6568",
                      textDecoration: "none",
                      borderBottom: "1px solid rgba(34, 31, 34, 0.08)",
                    }}
                  >
                    {h.text}
                  </a>
                ))}
              </nav>
            </details>
          )}

          {showTocPanel && (
            <aside className="website-pad-preview-toc--inline">
              <h2
                style={{
                  fontSize: 13,
                  fontWeight: 600,
                  color: "#221f22",
                  margin: "0 0 12px",
                }}
              >
                On this page
              </h2>
              {headings.length > 0 ? (
                <nav>
                  {headings.map((h) => (
                    <a
                      key={h.id}
                      href={`#preview-${h.id}`}
                      style={{
                        display: "block",
                        padding: "7px 0",
                        paddingLeft: h.level === 3 ? 12 : 0,
                        fontSize: h.level === 3 ? 12.5 : 13,
                        lineHeight: 1.45,
                        color: "#6b6568",
                        textDecoration: "none",
                        borderBottom: "1px solid rgba(34, 31, 34, 0.08)",
                      }}
                    >
                      {h.text}
                    </a>
                  ))}
                </nav>
              ) : (
                <p style={{ fontSize: 12.5, lineHeight: 1.5, color: "#6b6568", margin: 0 }}>
                  Add <code style={{ fontFamily: "monospace" }}>## Heading</code> or Heading 2/3 sections in the Pad to populate links here.
                </p>
              )}
            </aside>
          )}

          <div className="website-pad-preview-prose">
            {markdown.trim() ? (
              renderedBody
            ) : (
              <p style={{ color: "#6b6568", fontStyle: "italic" }}>
                Start writing in the Stationery Pad to see the exact live blog preview here.
              </p>
            )}
          </div>

          {tags.length > 0 && (
            <div
              style={{
                clear: "both",
                display: "flex",
                flexWrap: "wrap",
                gap: 8,
                marginTop: 32,
                paddingTop: 20,
                borderTop: "1px solid rgba(34, 31, 34, 0.1)",
              }}
            >
              {tags.map((tag) => (
                <span
                  key={tag}
                  style={{
                    fontSize: 12.5,
                    fontWeight: 500,
                    padding: "5px 12px",
                    borderRadius: 999,
                    border: "1px solid rgba(34, 31, 34, 0.1)",
                    background: "#f5f4f2",
                    color: "#6b6568",
                  }}
                >
                  {tag}
                </span>
              ))}
            </div>
          )}
        </div>

        <section className="website-pad-preview-cta" aria-label="Bottom call to action">
          <div style={{ display: "flex", flexDirection: "column", gap: 8, maxWidth: 620 }}>
            <h2
              style={{
                fontSize: "clamp(22px, 2.3vw, 30px)",
                fontWeight: 500,
                lineHeight: 1.15,
                letterSpacing: "-0.025em",
                color: "#221f22",
                margin: 0,
              }}
            >
              Explore continuous recovery readiness with MeshDefend.
            </h2>
            <p style={{ margin: 0, color: "#6b6568", fontSize: 15, lineHeight: 1.58 }}>
              Schedule a walk-through to review multi-vendor telemetry, cleanroom verification,
              and governed recovery across your environment.
            </p>
          </div>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 20, flexWrap: "wrap" }}>
            <span
              className="website-pad-preview-demo-btn"
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "12px 22px",
                backgroundColor: "#f2562d",
                color: "#ffffff",
                borderRadius: 6,
                fontSize: 14,
                fontWeight: 500,
                whiteSpace: "nowrap",
              }}
            >
              Book a demo
            </span>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                fontSize: 14.5,
                fontWeight: 500,
                color: "#d93a1a",
                padding: "6px 0",
                borderBottom: "1px solid rgba(217, 58, 26, 0.38)",
              }}
            >
              <span>All blogs</span>
              <span aria-hidden="true">→</span>
            </span>
          </div>
        </section>

        {relatedList.length > 0 && (
          <section style={{ marginTop: 48 }} aria-label="Related blogs preview">
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 16,
                marginBottom: 20,
              }}
            >
              <h2
                style={{
                  fontSize: "clamp(20px, 2vw, 24px)",
                  fontWeight: 500,
                  letterSpacing: "-0.02em",
                  color: "#221f22",
                  margin: 0,
                }}
              >
                Related blogs
              </h2>
              {isRelatedCarousel && (
                <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                  <button
                    type="button"
                    onClick={() => scrollRelatedBy(-1)}
                    disabled={!relatedScroll.canPrev}
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: 999,
                      border: "1px solid rgba(34, 31, 34, 0.14)",
                      background: "#ffffff",
                      color: "#221f22",
                      cursor: relatedScroll.canPrev ? "pointer" : "default",
                      opacity: relatedScroll.canPrev ? 1 : 0.35,
                    }}
                  >
                    ←
                  </button>
                  <button
                    type="button"
                    onClick={() => scrollRelatedBy(1)}
                    disabled={!relatedScroll.canNext}
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: 999,
                      border: "1px solid rgba(34, 31, 34, 0.14)",
                      background: "#ffffff",
                      color: "#221f22",
                      cursor: relatedScroll.canNext ? "pointer" : "default",
                      opacity: relatedScroll.canNext ? 1 : 0.35,
                    }}
                  >
                    →
                  </button>
                </div>
              )}
            </div>

            <div
              ref={relatedTrackRef}
              onScroll={isRelatedCarousel ? updateRelatedScroll : undefined}
              className={
                isRelatedCarousel
                  ? "website-pad-preview-related-track"
                  : "website-pad-preview-related-grid"
              }
            >
              {relatedList.map((rel, relIdx) => {
                const rawImg =
                  rel.coverImageUrl || extractFirstMarkdownImageUrl(rel.contentMarkdown || "");
                const relSrc = rawImg
                  ? sanitizePreviewImage(rawImg)
                  : getDefaultWebsiteBlogCover(rel.slug || rel.id, relIdx);
                return (
                  <div key={rel.id} className="website-pad-preview-related-card">
                    <div
                      style={{
                        width: "100%",
                        aspectRatio: "16 / 10",
                        borderRadius: 12,
                        overflow: "hidden",
                        background: "#f5f4f2",
                        marginBottom: 14,
                      }}
                    >
                      <img
                        src={relSrc}
                        alt={rel.coverImageAlt || rel.title}
                        style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                      />
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10, flexWrap: "wrap" }}>
                      <span
                        style={{
                          padding: "4px 10px",
                          borderRadius: 999,
                          background: "rgba(242, 86, 45, 0.1)",
                          color: "#d93a1a",
                          fontSize: 12,
                          fontWeight: 500,
                        }}
                      >
                        {rel.category}
                      </span>
                      <span style={{ fontSize: 13, color: "#6b6568" }}>{rel.publishedLabel}</span>
                      <span style={{ color: "rgba(34, 31, 34, 0.25)", fontSize: 13 }}>·</span>
                      <span style={{ fontSize: 13, color: "#6b6568", textTransform: "lowercase" }}>
                        {rel.readTimeLabel}
                      </span>
                    </div>
                    <h3
                      style={{
                        fontSize: "clamp(17px, 1.35vw, 19.5px)",
                        fontWeight: 600,
                        lineHeight: 1.32,
                        letterSpacing: "-0.02em",
                        color: "#221f22",
                        margin: "0 0 8px",
                        display: "-webkit-box",
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: "vertical",
                        overflow: "hidden",
                      }}
                    >
                      {rel.title}
                    </h3>
                    <p
                      style={{
                        fontSize: 14,
                        lineHeight: 1.55,
                        color: "#6b6568",
                        margin: "0 0 14px",
                        display: "-webkit-box",
                        WebkitLineClamp: 3,
                        WebkitBoxOrient: "vertical",
                        overflow: "hidden",
                      }}
                    >
                      {rel.excerpt || deriveExcerptFromMarkdown(rel.contentMarkdown || "")}
                    </p>
                    <span style={{ fontSize: 13.5, fontWeight: 500, color: "#221f22" }}>
                      Read blog →
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </article>
    </div>
  );
}
