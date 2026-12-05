"use client";

import { PERSONAL_HUB_SECTION } from "@/components/personal-hub";
import { HubSparkle, WorkspaceHubGrid, type HubCardItem } from "@/components/workspace-hub-grid";

const ANALYTICS_BARS = [
  { x: 54, y: 68, h: 34, fill: "#DDD6FE" },
  { x: 88, y: 50, h: 52, fill: "#A78BFA" },
  { x: 122, y: 34, h: 68, fill: "#7C3AED" },
];

const ANALYTICS_NODES = [
  { cx: 56, cy: 54 },
  { cx: 90, cy: 34 },
  { cx: 116, cy: 40 },
];

const ACTIVITY_ROWS = [
  { y: 22, cy: 33, w: 74, nodeFill: "#7C3AED", pillFill: "#7C3AED", dotFill: "#FFFFFF", barFill: "#DDD6FE", barW: 36 },
  { y: 54, cy: 65, w: 86, nodeFill: "#DDD6FE", pillFill: "#DDD6FE", dotFill: "#7C3AED", barFill: "#A78BFA", barW: 48 },
  { y: 86, cy: 97, w: 66, nodeFill: "#A78BFA", pillFill: "#8B5CF6", dotFill: "#FFFFFF", barFill: "#EDE9FE", barW: 30 },
];

function CollectionsLogo() {
  return (
    <svg viewBox="0 0 200 130" className="h-[84px] w-full max-w-[144px]" fill="none" aria-hidden="true">
      {/* Top-right sparkle accent */}
      <HubSparkle cx={154} cy={31} r={8.5} />

      {/* Back folder body & tab */}
      <path
        d="M50 34C50 29.5817 53.5817 26 58 26H83.5C86.4 26 89.1 27.5 90.6 30L94 35.5H137C143.075 35.5 148 40.4249 148 46.5V94C148 100.627 142.627 106 136 106H62C55.3726 106 50 100.627 50 94V34Z"
        fill="#6D28D9"
      />

      {/* Pastel lavender curated signal sheet peeking inside */}
      <rect x="59" y="39" width="80" height="32" rx="8" fill="#DDD6FE" />
      <rect x="68" y="46" width="42" height="5" rx="2.5" fill="#7C3AED" />
      <rect x="118" y="45" width="12" height="7" rx="3.5" fill="#A78BFA" />

      {/* Front purple folder pocket */}
      <rect x="50" y="55" width="98" height="51" rx="13" fill="#7C3AED" />
      <rect x="64" y="70" width="34" height="7" rx="3.5" fill="#DDD6FE" />
      <rect x="64" y="82" width="52" height="5.5" rx="2.75" fill="#C4B5FD" opacity="0.85" />

      {/* Crisp lavender folder ribbon notch on right */}
      <path d="M126 55H138V77L132 72.5L126 77V55Z" fill="#DDD6FE" />
    </svg>
  );
}

function GtmAnalyticsLogo() {
  return (
    <svg viewBox="0 0 200 130" className="h-[84px] w-full max-w-[144px]" fill="none" aria-hidden="true">
      {/* Top-left sparkle accent */}
      <HubSparkle cx={56} cy={30} r={8} />

      {/* Soft lavender chart baseline */}
      <rect x="44" y="102" width="112" height="5" rx="2.5" fill="#C4B5FD" opacity="0.55" />

      {/* Ascending duotone bars */}
      {ANALYTICS_BARS.map((bar) => (
        <rect key={bar.x} x={bar.x} y={bar.y} width="24" height={bar.h} rx="7" fill={bar.fill} />
      ))}

      {/* Rising trend line with crisp surface cutout */}
      <path
        d="M56 54L90 34L116 40L145 20"
        className="stroke-[#F9FAFB] dark:stroke-[#09090B]"
        strokeWidth="7.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M56 54L90 34L116 40L145 20"
        stroke="#7C3AED"
        strokeWidth="3.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M134 19L147.5 18.5L143.5 31"
        stroke="#7C3AED"
        strokeWidth="3.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {ANALYTICS_NODES.map((node) => (
        <circle
          key={`${node.cx}-${node.cy}`}
          cx={node.cx}
          cy={node.cy}
          r="4.5"
          fill="#DDD6FE"
          stroke="#6D28D9"
          strokeWidth="2.2"
        />
      ))}
    </svg>
  );
}

function TeamActivityLogo() {
  return (
    <svg viewBox="0 0 200 130" className="h-[84px] w-full max-w-[144px]" fill="none" aria-hidden="true">
      {/* Vertical timeline spine */}
      <rect x="52" y="28" width="4" height="74" rx="2" fill="#A78BFA" opacity="0.55" />

      {ACTIVITY_ROWS.map((row) => (
        <g key={row.cy}>
          <circle
            cx="54"
            cy={row.cy}
            r="7.5"
            fill={row.nodeFill}
            className="stroke-[#F9FAFB] dark:stroke-[#09090B]"
            strokeWidth="3"
          />
          <rect x="70" y={row.y} width={row.w} height="22" rx="11" fill={row.pillFill} />
          <circle cx="82" cy={row.cy} r="4" fill={row.dotFill} />
          <rect x="91" y={row.cy - 3} width={row.barW} height="6" rx="3" fill={row.barFill} />
        </g>
      ))}
    </svg>
  );
}

function TeamAdminLogo() {
  return (
    <svg viewBox="0 0 200 130" className="h-[84px] w-full max-w-[144px]" fill="none" aria-hidden="true">
      {/* Main security shield */}
      <path
        d="M100 18L140 31V62C140 86.2 123 104.2 100 112C77 104.2 60 86.2 60 62V31L100 18Z"
        fill="#6D28D9"
      />
      {/* Lighter violet right facet */}
      <path
        d="M100 18L140 31V62C140 86.2 123 104.2 100 112V18Z"
        fill="#7C3AED"
      />

      {/* Crisp pastel lavender member silhouette inside shield */}
      <circle cx="100" cy="52" r="10.5" fill="#F5F3FF" />
      <path
        d="M80.5 80.5C83 71.5 90.6 66.8 100 66.8C109.4 66.8 117 71.5 119.5 80.5C114.2 85.7 107.4 89 100 89C92.6 89 85.8 85.7 80.5 80.5Z"
        fill="#F5F3FF"
      />

      {/* Overlapping circular slate-ring verified lavender medallion */}
      <circle
        cx="136"
        cy="92"
        r="19"
        fill="#C4B5FD"
        stroke="#71717A"
        strokeWidth="3.5"
      />
      <path
        d="M129.5 92L134 96.5L143.5 87"
        stroke="#5B21B6"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function TeamsHub({ isAdmin }: { isAdmin: boolean }) {
  const items: HubCardItem[] = [
    {
      id: "team-collections",
      label: "Collections",
      href: "/collections",
      logo: <CollectionsLogo />,
    },
    {
      id: "team-analytics",
      label: "GTM Analytics",
      href: "/team/analytics",
      logo: <GtmAnalyticsLogo />,
    },
    {
      id: "team-activity",
      label: "Team Activity",
      href: "/activity",
      logo: <TeamActivityLogo />,
    },
    ...(isAdmin
      ? [
          {
            id: "team-admin",
            label: "Team Admin",
            href: "/team",
            logo: <TeamAdminLogo />,
          },
        ]
      : []),
  ];

  return (
    <WorkspaceHubGrid
      sections={[
        {
          id: "teams",
          title: "Teams",
          subtitle:
            "Organize shared intelligence collections, track GTM performance, and manage team access.",
          ariaLabel: "Team workspaces",
          items,
        },
        PERSONAL_HUB_SECTION,
      ]}
    />
  );
}
