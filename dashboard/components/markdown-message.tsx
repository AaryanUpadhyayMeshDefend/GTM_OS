"use client";

import type { ReactNode } from "react";
import { parseInlineTokens, parseMarkdownBlocks } from "@/lib/markdown-blocks";

function renderInline(text: string): ReactNode[] {
  return parseInlineTokens(text).map((tok, i) => {
    switch (tok.type) {
      case "bold":
        return (
          <strong key={i} className="font-semibold text-slate-900 dark:text-zinc-100">
            {tok.text}
          </strong>
        );
      case "italic":
        return (
          <em key={i} className="italic text-slate-700 dark:text-zinc-300">
            {tok.text}
          </em>
        );
      case "code":
        return (
          <code
            key={i}
            className="rounded bg-slate-200/75 px-1.5 py-0.5 font-mono text-[11.5px] text-slate-800 dark:bg-zinc-800 dark:text-zinc-200"
          >
            {tok.text}
          </code>
        );
      case "link":
        return (
          <a
            key={i}
            href={tok.url}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-blue-700 underline decoration-blue-300 underline-offset-2 hover:text-blue-900 dark:text-indigo-400 dark:decoration-indigo-500/40 dark:hover:text-indigo-300"
          >
            {tok.label}
          </a>
        );
      case "ref":
        return (
          <span
            key={i}
            className="ml-1 inline-flex items-center rounded-md border border-slate-200/80 bg-slate-100/80 px-1.5 py-0.2 text-[10px] font-medium text-slate-500 align-baseline dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-400"
          >
            {tok.label}
          </span>
        );
      default:
        return <span key={i}>{tok.text}</span>;
    }
  });
}

/** Crisp formatted Markdown renderer for AI assistant bubbles across Super Intelligence, LinkedIn Studio, Blog Studio, and Content Workspace. */
export function MarkdownMessage({
  content,
  className = "",
}: {
  content: string;
  className?: string;
}) {
  const blocks = parseMarkdownBlocks(content);
  if (blocks.length === 0) {
    return <p className={`text-[13px] leading-relaxed text-slate-700 dark:text-zinc-300 ${className}`}>{content}</p>;
  }

  return (
    <div className={`space-y-2.5 text-[13px] leading-[1.6] text-slate-700 dark:text-zinc-300 ${className}`}>
      {blocks.map((block, idx) => {
        switch (block.type) {
          case "heading": {
            const cls =
              block.level === 1
                ? "mt-3.5 first:mt-0 text-[15px] font-bold tracking-tight text-slate-900 dark:text-zinc-100"
                : block.level === 2
                  ? "mt-3.5 first:mt-0 text-[14px] font-bold tracking-tight text-slate-900 dark:text-zinc-100"
                  : "mt-3 first:mt-0 text-[13px] font-semibold tracking-tight text-slate-900 border-b border-slate-100 pb-1 dark:text-zinc-100 dark:border-zinc-800";
            return (
              <h3 key={idx} className={cls}>
                {renderInline(block.text)}
              </h3>
            );
          }

          case "paragraph":
            return (
              <p key={idx} className="leading-[1.6] text-slate-700 dark:text-zinc-300">
                {renderInline(block.text)}
              </p>
            );

          case "ul":
            return (
              <ul key={idx} className="space-y-1.5 pl-4">
                {block.items.map((item, i) => (
                  <li
                    key={i}
                    className={`flex items-start gap-2 ${item.indent ? "ml-4" : ""}`}
                  >
                    <span
                      aria-hidden="true"
                      className="mt-[0.52rem] size-1.5 shrink-0 rounded-full bg-slate-400 dark:bg-zinc-500"
                    />
                    <span className="min-w-0 flex-1 leading-[1.6]">
                      {renderInline(item.text)}
                    </span>
                  </li>
                ))}
              </ul>
            );

          case "ol":
            return (
              <ol
                key={idx}
                start={block.start}
                className="list-decimal space-y-1.5 pl-5 marker:font-semibold marker:text-slate-500 dark:marker:text-zinc-400"
              >
                {block.items.map((item, i) => (
                  <li key={i} className="pl-1 leading-[1.6]">
                    {renderInline(item)}
                  </li>
                ))}
              </ol>
            );

          case "blockquote":
            return (
              <blockquote
                key={idx}
                className="rounded-r-lg border-l-2 border-slate-300 bg-slate-50 px-3 py-2 text-[12.5px] italic leading-relaxed text-slate-600 dark:border-zinc-700 dark:bg-zinc-900/70 dark:text-zinc-400"
              >
                {block.lines.map((line, i) => (
                  <p key={i}>{renderInline(line)}</p>
                ))}
              </blockquote>
            );

          case "code":
            return (
              <pre
                key={idx}
                className="overflow-x-auto rounded-lg bg-slate-900 px-3.5 py-2.5 font-mono text-[11.5px] leading-relaxed text-slate-100 dark:border dark:border-zinc-800 dark:bg-[#0B0B0E] dark:text-zinc-200"
              >
                <code>{block.code}</code>
              </pre>
            );

          case "table":
            return (
              <div key={idx} className="overflow-x-auto rounded-lg border border-slate-200 dark:border-zinc-800">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] font-semibold text-slate-700 dark:bg-zinc-900 dark:text-zinc-300">
                    <tr>
                      {block.headers.map((h, i) => (
                        <th key={i} className="border-b border-slate-200 px-3 py-2 dark:border-zinc-800">
                          {renderInline(h)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white dark:divide-zinc-800/80 dark:bg-[#111114]">
                    {block.rows.map((row, rIdx) => (
                      <tr key={rIdx}>
                        {row.map((cell, cIdx) => (
                          <td key={cIdx} className="px-3 py-2 text-slate-700 dark:text-zinc-300">
                            {renderInline(cell)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );

          case "hr":
            return <hr key={idx} className="my-2 border-slate-200/80 dark:border-zinc-800" />;
        }
      })}
    </div>
  );
}
