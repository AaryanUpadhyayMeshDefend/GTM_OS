"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { HubSparkle, WorkspaceHubGrid, type HubCardItem } from "@/components/workspace-hub-grid";

function PersonalNotesLogo() {
  return (
    <svg viewBox="0 0 200 130" className="h-[84px] w-full max-w-[144px]" fill="none" aria-hidden="true">
      {/* Purple cover backing */}
      <rect x="52" y="25" width="80" height="84" rx="14" fill="#6D28D9" />
      {/* Front pastel lavender page */}
      <rect
        x="62"
        y="19"
        width="82"
        height="86"
        rx="14"
        fill="#DDD6FE"
        className="stroke-[#C4B5FD]/70 dark:stroke-transparent"
        strokeWidth="1.5"
      />
      {/* Note lines */}
      <rect x="74" y="37" width="44" height="7" rx="3.5" fill="#7C3AED" />
      <rect x="74" y="51" width="56" height="5.5" rx="2.75" fill="#A78BFA" />
      <rect x="74" y="63" width="38" height="5.5" rx="2.75" fill="#A78BFA" opacity="0.75" />

      {/* Diagonal stylus pen */}
      <g transform="translate(136 82) rotate(36)">
        <rect
          x="-6"
          y="-22"
          width="12"
          height="36"
          rx="4"
          fill="#7C3AED"
          className="stroke-[#F9FAFB] dark:stroke-[#09090B]"
          strokeWidth="3.5"
        />
        <path d="M-4 14H4L0 23Z" fill="#FFFFFF" />
      </g>
    </svg>
  );
}

const TODO_ROWS = [
  { y: 33, done: true, lineW: 42, lineFill: "#7C3AED" },
  { y: 57, done: true, lineW: 34, lineFill: "#A78BFA" },
  { y: 81, done: false, lineW: 40, lineFill: "#C4B5FD" },
];

function PersonalTodosLogo() {
  return (
    <svg viewBox="0 0 200 130" className="h-[84px] w-full max-w-[144px]" fill="none" aria-hidden="true">
      {/* Soft lavender checklist board */}
      <rect
        x="53"
        y="20"
        width="94"
        height="90"
        rx="16"
        fill="#DDD6FE"
        className="stroke-[#C4B5FD]/70 dark:stroke-transparent"
        strokeWidth="1.5"
      />

      {TODO_ROWS.map((row) => (
        <g key={row.y}>
          <rect
            x="66"
            y={row.y}
            width="16"
            height="16"
            rx="5"
            fill={row.done ? "#7C3AED" : "#F5F3FF"}
            stroke={row.done ? undefined : "#7C3AED"}
            strokeWidth={row.done ? undefined : 2.2}
          />
          {row.done && (
            <path
              d={`M70 ${row.y + 8}L73 ${row.y + 11}L78.5 ${row.y + 5}`}
              stroke="#FFFFFF"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
          <rect x="90" y={row.y + 5} width={row.lineW} height="6" rx="3" fill={row.lineFill} />
        </g>
      ))}
    </svg>
  );
}

function PersonalFollowUpsLogo() {
  return (
    <svg viewBox="0 0 200 130" className="h-[84px] w-full max-w-[144px]" fill="none" aria-hidden="true">
      {/* Purple reminder speech bubble */}
      <path
        d="M50 40C50 31.1634 57.1634 24 66 24H126C134.837 24 142 31.1634 142 40V76C142 84.8366 134.837 92 126 92H80L56 108V92H66C57.1634 92 50 84.8366 50 76V40Z"
        fill="#7C3AED"
      />
      <rect x="67" y="45" width="50" height="7" rx="3.5" fill="#FFFFFF" />
      <rect x="67" y="60" width="34" height="6" rx="3" fill="#DDD6FE" />

      {/* Overlapping circular slate-ring reminder clock */}
      <circle cx="135" cy="89" r="19" fill="#C4B5FD" stroke="#71717A" strokeWidth="3.5" />
      <path
        d="M135 79.5V89.5L141.5 93"
        stroke="#5B21B6"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function PersonalSavedLogo() {
  return (
    <svg viewBox="0 0 200 130" className="h-[84px] w-full max-w-[144px]" fill="none" aria-hidden="true">
      {/* Top-left sparkle accent */}
      <HubSparkle cx={48} cy={34} r={7.5} />

      {/* Soft lavender backing card */}
      <rect x="52" y="28" width="84" height="76" rx="14" fill="#DDD6FE" />

      {/* Front rich purple vault card */}
      <rect
        x="64"
        y="21"
        width="84"
        height="86"
        rx="14"
        fill="#7C3AED"
        className="stroke-[#F9FAFB] dark:stroke-[#09090B]"
        strokeWidth="3.5"
      />

      {/* Clean bookmark ribbon */}
      <path d="M90 37H122V86L106 74.5L90 86V37Z" fill="#EDE9FE" />
    </svg>
  );
}

function PersonalPromptsLogo() {
  return (
    <svg viewBox="0 0 200 130" className="h-[84px] w-full max-w-[144px]" fill="none" aria-hidden="true">
      {/* Top-right sparkle accent */}
      <HubSparkle cx={148} cy={29} r={8.5} />

      {/* Dark purple prompt frame */}
      <rect x="48" y="26" width="104" height="78" rx="16" fill="#6D28D9" />
      {/* Inner soft lavender terminal block */}
      <rect x="58" y="38" width="84" height="54" rx="10" fill="#DDD6FE" />

      {/* Geometric chevron + prompt pill */}
      <path
        d="M71 57L81 65L71 73"
        stroke="#6D28D9"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect x="90" y="62" width="32" height="6" rx="3" fill="#7C3AED" />
    </svg>
  );
}

function PersonalFocusLogo() {
  return (
    <svg viewBox="0 0 200 130" className="h-[84px] w-full max-w-[144px]" fill="none" aria-hidden="true">
      {/* Top-right sparkle accent */}
      <HubSparkle cx={142} cy={28} r={8} />

      {/* Concentric focus rings */}
      <circle cx="100" cy="65" r="41" fill="#DDD6FE" />
      <circle cx="100" cy="65" r="27" fill="#7C3AED" />
      <circle cx="100" cy="65" r="13" fill="#F5F3FF" />
      <circle cx="100" cy="65" r="5.5" fill="#5B21B6" />
    </svg>
  );
}

type PersonalCardSpec = HubCardItem & {
  summary: string;
  proposedScope: string[];
};

const PERSONAL_CARDS: PersonalCardSpec[] = [
  {
    id: "notes",
    label: "Notes",
    href: "/personal/notes",
    logo: <PersonalNotesLogo />,
    summary: "Tactile real-paper writer pad with highlights, checklists, tables, callouts, and instant auto-save.",
    proposedScope: [
      "Rich stationery pages with ruled lines, dot grid & custom typography",
      "Slash commands (/), marker highlights, tables & voice dictation",
      "Convert any selected note line into a Personal To-Do in 1 click",
    ],
  },
  {
    id: "todos",
    label: "To-Dos",
    href: "/personal/todos",
    logo: <PersonalTodosLogo />,
    summary: "Personal action checklist for daily outreach, drafting, and follow-up work.",
    proposedScope: [
      "Fast add / check off tasks for Today & Upcoming",
      "Optional priority or due date",
      "Keep visible only to your own account",
    ],
  },
  {
    id: "follow-ups",
    label: "Follow-Ups",
    href: "/personal/follow-ups",
    logo: <PersonalFollowUpsLogo />,
    summary: "Private reminders for leads, RFP deadlines, or claimed accounts you need to ping.",
    proposedScope: [
      "Track next touch date per prospect or opportunity",
      "Surface overdue follow-ups before morning prep",
      "Optional quick snooze or mark done",
    ],
  },
  {
    id: "my-saved",
    label: "My Saved",
    href: "#my-saved",
    logo: <PersonalSavedLogo />,
    summary: "One private place for everything you personally bookmarked across all radars.",
    proposedScope: [
      "Combined view of your saved Posts, Web Intel, Incidents, RFPs & Hiring",
      "Filter by module or search your personal bookmarks",
      "Promote an item to a Team Collection whenever ready",
    ],
  },
  {
    id: "prompt-snippets",
    label: "Prompt Snippets",
    href: "#prompt-snippets",
    logo: <PersonalPromptsLogo />,
    summary: "Reusable Ask AI prompts and Studio templates you run often.",
    proposedScope: [
      "Save custom research or briefing prompts with one click",
      "Launch directly in Ask AI or LinkedIn / Blog Studio",
      "Keep personal templates separate from workspace defaults",
    ],
  },
  {
    id: "daily-focus",
    label: "Daily Focus",
    href: "#daily-focus",
    logo: <PersonalFocusLogo />,
    summary: "Lightweight today view pulling top 3 priorities and deadlines in one spot.",
    proposedScope: [
      "Pick 1-3 top priorities for the day",
      "Optional roll-up of your closing RFPs or due tasks",
      "Keep it minimal or drop if To-Dos covers it",
    ],
  },
];

export function PersonalHub() {
  const [previewCard, setPreviewCard] = useState<PersonalCardSpec | null>(null);

  useEffect(() => {
    if (!previewCard) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPreviewCard(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [previewCard]);

  return (
    <>
      <WorkspaceHubGrid
        title="Personal"
        subtitle="Your private workspace for notes, to-dos, and shortcuts. Click any card to review scope."
        ariaLabel="Personal workspaces"
        items={PERSONAL_CARDS}
        onCardClick={(card) => {
          const match = PERSONAL_CARDS.find((item) => item.id === card.id) || null;
          setPreviewCard(match);
        }}
      />

      {previewCard && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-xs dark:bg-black/70"
          role="dialog"
          aria-modal="true"
          aria-labelledby="personal-card-preview-title"
          onClick={() => setPreviewCard(null)}
        >
          <div
            className="w-full max-w-md rounded-xl border border-slate-200/90 bg-white p-5 shadow-xl dark:border-zinc-800 dark:bg-[#111114]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="inline-flex rounded-full border border-violet-200/90 bg-violet-50 px-2 py-0.5 text-[10.5px] font-medium text-violet-700 dark:border-violet-500/30 dark:bg-violet-500/15 dark:text-violet-300">
                  UI Draft · Scope Review
                </span>
                <h2
                  id="personal-card-preview-title"
                  className="mt-2 text-base font-semibold tracking-tight text-slate-900 dark:text-zinc-100"
                >
                  {previewCard.label}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setPreviewCard(null)}
                aria-label="Close preview"
                className="grid size-7 cursor-pointer place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                <X size={15} />
              </button>
            </div>

            <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-zinc-400">
              {previewCard.summary}
            </p>

            <div className="mt-4 rounded-lg border border-slate-200/80 bg-[#F9FAFB] p-3.5 dark:border-zinc-800 dark:bg-[#17171B]">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                Proposed Inside {previewCard.label}
              </p>
              <ul className="mt-2 space-y-1.5 text-xs text-slate-700 dark:text-zinc-300">
                {previewCard.proposedScope.map((point) => (
                  <li key={point} className="flex items-start gap-2">
                    <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-violet-500" />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            </div>

            <p className="mt-3 text-[11px] text-slate-400 dark:text-zinc-500">
              Let me know which features to keep, change, or remove before we build this view and storage.
            </p>
          </div>
        </div>
      )}
    </>
  );
}
