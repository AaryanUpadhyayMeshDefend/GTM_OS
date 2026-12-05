"use client";

import {
  WorkspaceHubGrid,
  type HubCardItem,
  type WorkspaceHubSection,
} from "@/components/workspace-hub-grid";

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

export const PERSONAL_CARDS: HubCardItem[] = [
  {
    id: "notes",
    label: "Notes",
    href: "/personal/notes",
    logo: <PersonalNotesLogo />,
  },
  {
    id: "todos",
    label: "To-Dos",
    href: "/personal/todos",
    logo: <PersonalTodosLogo />,
  },
  {
    id: "follow-ups",
    label: "Follow-Ups",
    href: "/personal/follow-ups",
    logo: <PersonalFollowUpsLogo />,
  },
];

export const PERSONAL_HUB_SECTION: WorkspaceHubSection = {
  id: "personal",
  title: "Personal",
  subtitle: "Your private workspace for notes, to-dos, and follow-ups.",
  ariaLabel: "Personal workspaces",
  items: PERSONAL_CARDS,
};

export function PersonalHub() {
  return <WorkspaceHubGrid sections={[PERSONAL_HUB_SECTION]} />;
}
