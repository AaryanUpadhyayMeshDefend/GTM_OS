"use client";

import { useEffect, useRef, useState } from "react";
import { Palette } from "lucide-react";
import type {
  NoteFontFamily,
  NoteFontSize,
  NotePaperRuling,
  NotePaperTone,
  NoteSheetWidth,
} from "@/lib/personal-notes-utils";

export type StudioPaperPrefs = {
  paperTone: NotePaperTone;
  paperRuling: NotePaperRuling;
  fontFamily: NoteFontFamily;
  fontSize: NoteFontSize;
  sheetWidth: NoteSheetWidth;
};

export const DEFAULT_STUDIO_PAPER_PREFS: StudioPaperPrefs = {
  paperTone: "white",
  paperRuling: "plain",
  fontFamily: "sans",
  fontSize: "md",
  sheetWidth: "standard",
};

export const PAPER_TONE_SWATCHES: Array<{
  id: NotePaperTone;
  label: string;
  previewClass: string;
}> = [
  {
    id: "white",
    label: "White",
    previewClass: "bg-white border-slate-300 dark:bg-zinc-900 dark:border-zinc-700",
  },
  { id: "ivory", label: "Ivory", previewClass: "bg-[#FBF8F1] border-amber-300" },
  { id: "sage", label: "Sage", previewClass: "bg-[#F3F7F4] border-emerald-300" },
  { id: "midnight", label: "Midnight", previewClass: "bg-[#141923] border-slate-600" },
];

export const STUDIO_PAPER_TONE_CLASS: Record<NotePaperTone, string> = {
  white:
    "border-slate-200/90 bg-white text-slate-900 dark:border-zinc-800 dark:bg-[#111114] dark:text-zinc-100",
  ivory:
    "border-amber-200/75 bg-[#FBF8F1] text-[#1E1B16] dark:border-amber-900/40 dark:bg-[#171511] dark:text-[#F3EFE6]",
  sage:
    "border-emerald-200/70 bg-[#F3F7F4] text-[#16221B] dark:border-emerald-900/40 dark:bg-[#101713] dark:text-[#E5EFE8]",
  midnight:
    "writer-paper-midnight border-slate-700/70 bg-[#141923] text-slate-100 dark:border-zinc-700/70 dark:bg-[#0D1119] dark:text-zinc-100",
};

export const STUDIO_PAPER_RULING_CLASS: Record<NotePaperRuling, string> = {
  plain: "",
  ruled: "writer-paper-ruled",
  dots: "writer-paper-dots",
};

export const STUDIO_PAPER_FONT_CLASS: Record<NoteFontFamily, string> = {
  sans: "writer-font-sans",
  serif: "writer-font-serif",
  mono: "writer-font-mono",
};

export const STUDIO_PAPER_SIZE_CLASS: Record<NoteFontSize, string> = {
  sm: "text-[14px] leading-[1.72]",
  md: "text-[15.5px] leading-[1.8]",
  lg: "text-[17.5px] leading-[1.82]",
};

export function useStudioPaperPrefs(
  storageKey: string,
  defaults?: Partial<StudioPaperPrefs>,
): [StudioPaperPrefs, (patch: Partial<StudioPaperPrefs>) => void] {
  const initial: StudioPaperPrefs = { ...DEFAULT_STUDIO_PAPER_PREFS, ...defaults };
  const [prefs, setPrefs] = useState<StudioPaperPrefs>(initial);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<StudioPaperPrefs>;
      setPrefs((prev) => ({
        paperTone: parsed.paperTone ?? prev.paperTone,
        paperRuling: parsed.paperRuling ?? prev.paperRuling,
        fontFamily: parsed.fontFamily ?? prev.fontFamily,
        fontSize: parsed.fontSize ?? prev.fontSize,
        sheetWidth: parsed.sheetWidth ?? prev.sheetWidth,
      }));
    } catch {
      // Ignore storage errors
    }
  }, [storageKey]);

  const updatePrefs = (patch: Partial<StudioPaperPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // Ignore storage quota
      }
      return next;
    });
  };

  return [prefs, updatePrefs];
}

export function StudioPaperStyleButton({
  prefs,
  onChange,
  showWidthOption = false,
}: {
  prefs: StudioPaperPrefs;
  onChange: (patch: Partial<StudioPaperPrefs>) => void;
  showWidthOption?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onEsc);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Paper & Typography"
        className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-md px-2 text-[11px] font-medium transition hover:bg-black/5 dark:hover:bg-white/10 ${
          open ? "bg-black/5 dark:bg-white/10" : "opacity-80 hover:opacity-100"
        }`}
      >
        <Palette size={12} />
        Paper &amp; Aa
      </button>

      {open && (
        <div className="absolute right-0 top-8 z-50 w-64 space-y-3 rounded-xl border border-slate-200 bg-white p-3.5 text-slate-800 shadow-2xl ring-1 ring-slate-900/5 dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-200 dark:ring-white/10">
          <div>
            <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
              Paper Tone
            </p>
            <div className="grid grid-cols-4 gap-1.5">
              {PAPER_TONE_SWATCHES.map((sw) => (
                <button
                  key={sw.id}
                  type="button"
                  onClick={() => onChange({ paperTone: sw.id })}
                  className={`flex cursor-pointer flex-col items-center gap-1 rounded-lg border p-1.5 text-[10px] font-medium transition ${
                    prefs.paperTone === sw.id
                      ? "border-indigo-500 ring-1 ring-indigo-500"
                      : "border-slate-200 dark:border-zinc-800"
                  }`}
                >
                  <span className={`size-4 rounded-full border ${sw.previewClass}`} />
                  {sw.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
              Paper Texture
            </p>
            <div className="grid grid-cols-3 gap-1">
              {(["plain", "ruled", "dots"] as NotePaperRuling[]).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => onChange({ paperRuling: r })}
                  className={`cursor-pointer rounded-md border py-1 text-[11px] font-medium capitalize ${
                    prefs.paperRuling === r
                      ? "border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300"
                      : "border-slate-200 dark:border-zinc-800"
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
              Font Voice
            </p>
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  { id: "sans", label: "Sans" },
                  { id: "serif", label: "Serif" },
                  { id: "mono", label: "Mono" },
                ] as Array<{ id: NoteFontFamily; label: string }>
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => onChange({ fontFamily: f.id })}
                  className={`cursor-pointer rounded-md border py-1 text-[11px] font-medium ${
                    prefs.fontFamily === f.id
                      ? "border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300"
                      : "border-slate-200 dark:border-zinc-800"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className={showWidthOption ? "grid grid-cols-2 gap-2" : ""}>
            <div>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Size
              </p>
              <div className="grid grid-cols-3 gap-1">
                {(["sm", "md", "lg"] as NoteFontSize[]).map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => onChange({ fontSize: sz })}
                    className={`cursor-pointer rounded border py-0.5 text-[10.5px] font-semibold uppercase ${
                      prefs.fontSize === sz
                        ? "border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300"
                        : "border-slate-200 dark:border-zinc-800"
                    }`}
                  >
                    {sz}
                  </button>
                ))}
              </div>
            </div>

            {showWidthOption && (
              <div>
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Width
                </p>
                <div className="grid grid-cols-2 gap-1">
                  {(["standard", "wide"] as NoteSheetWidth[]).map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => onChange({ sheetWidth: w })}
                      className={`cursor-pointer rounded border py-0.5 text-[10.5px] font-medium capitalize ${
                        prefs.sheetWidth === w
                          ? "border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300"
                          : "border-slate-200 dark:border-zinc-800"
                      }`}
                    >
                      {w === "standard" ? "Std" : "Wide"}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

const BOLD_UPPER_START = 0x1d5d4;
const BOLD_LOWER_START = 0x1d5ee;
const BOLD_DIGIT_START = 0x1d7ec;
const ITALIC_UPPER_START = 0x1d608;
const ITALIC_LOWER_START = 0x1d622;

function normalizeStyledText(text: string): string {
  let out = "";
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp >= BOLD_UPPER_START && cp < BOLD_UPPER_START + 26) {
      out += String.fromCharCode(65 + (cp - BOLD_UPPER_START));
    } else if (cp >= BOLD_LOWER_START && cp < BOLD_LOWER_START + 26) {
      out += String.fromCharCode(97 + (cp - BOLD_LOWER_START));
    } else if (cp >= BOLD_DIGIT_START && cp < BOLD_DIGIT_START + 10) {
      out += String.fromCharCode(48 + (cp - BOLD_DIGIT_START));
    } else if (cp >= ITALIC_UPPER_START && cp < ITALIC_UPPER_START + 26) {
      out += String.fromCharCode(65 + (cp - ITALIC_UPPER_START));
    } else if (cp >= ITALIC_LOWER_START && cp < ITALIC_LOWER_START + 26) {
      out += String.fromCharCode(97 + (cp - ITALIC_LOWER_START));
    } else {
      out += ch;
    }
  }
  return out;
}

export function toggleLinkedInUnicodeStyle(text: string, style: "bold" | "italic"): string {
  if (!text) return text;
  const plain = normalizeStyledText(text);
  const targetStartUpper = style === "bold" ? BOLD_UPPER_START : ITALIC_UPPER_START;
  const targetStartLower = style === "bold" ? BOLD_LOWER_START : ITALIC_LOWER_START;

  // Check if all alpha chars are already in the requested style -> revert cleanly to plain
  let hasAlpha = false;
  let allAlreadyStyled = true;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    const isAsciiAlpha = (cp >= 65 && cp <= 90) || (cp >= 97 && cp <= 122);
    const inTarget =
      (cp >= targetStartUpper && cp < targetStartUpper + 26) ||
      (cp >= targetStartLower && cp < targetStartLower + 26);
    if (isAsciiAlpha || inTarget) {
      hasAlpha = true;
      if (!inTarget) allAlreadyStyled = false;
    }
  }
  if (hasAlpha && allAlreadyStyled) return plain;

  let out = "";
  for (const ch of plain) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp >= 65 && cp <= 90) {
      out += String.fromCodePoint(targetStartUpper + (cp - 65));
    } else if (cp >= 97 && cp <= 122) {
      out += String.fromCodePoint(targetStartLower + (cp - 97));
    } else if (style === "bold" && cp >= 48 && cp <= 57) {
      out += String.fromCodePoint(BOLD_DIGIT_START + (cp - 48));
    } else {
      out += ch;
    }
  }
  return out;
}
