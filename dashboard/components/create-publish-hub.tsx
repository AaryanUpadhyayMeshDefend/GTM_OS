"use client";

import { useId } from "react";
import { HubSparkle, WorkspaceHubGrid, type HubCardItem } from "@/components/workspace-hub-grid";

function AvatarMedallion({
  cx,
  cy,
  r,
  bgFill,
  bustFill,
  outerClassName,
  outerStrokeWidth = 0,
  ringColor,
  ringWidth = 0,
}: {
  cx: number;
  cy: number;
  r: number;
  bgFill: string;
  bustFill: string;
  outerClassName?: string;
  outerStrokeWidth?: number;
  ringColor?: string;
  ringWidth?: number;
}) {
  const clipId = useId();
  const headR = r * 0.28;
  const headCy = cy - r * 0.14;
  const bodyW = r * 0.62;
  const bodyTop = cy + r * 0.24;

  return (
    <g>
      <circle
        cx={cx}
        cy={cy}
        r={r}
        fill={bgFill}
        className={outerClassName}
        stroke={ringColor}
        strokeWidth={outerStrokeWidth || ringWidth}
      />
      <clipPath id={clipId}>
        <circle cx={cx} cy={cy} r={Math.max(1, r - ringWidth * 0.5)} />
      </clipPath>
      <g clipPath={`url(#${clipId})`}>
        <circle cx={cx} cy={headCy} r={headR} fill={bustFill} />
        <path
          d={`M${cx - bodyW} ${cy + r + 2} C${cx - bodyW} ${bodyTop} ${cx + bodyW} ${bodyTop} ${cx + bodyW} ${cy + r + 2} Z`}
          fill={bustFill}
        />
      </g>
    </g>
  );
}

function ContentWorkspaceLogo() {
  return (
    <svg viewBox="0 0 200 130" className="h-[84px] w-full max-w-[144px]" fill="none" aria-hidden="true">
      {/* Left vertical studio sidebar block */}
      <rect x="51" y="21" width="42" height="88" rx="12" fill="#6D28D9" />
      {/* Top-right active workspace tile */}
      <rect x="99" y="21" width="50" height="39" rx="12" fill="#7C3AED" />
      {/* Bottom-right soft lavender content tile */}
      <rect x="99" y="66" width="50" height="43" rx="12" fill="#DDD6FE" />
    </svg>
  );
}

function LinkedInStudioLogo() {
  return (
    <svg viewBox="0 0 200 130" className="h-[84px] w-full max-w-[144px]" fill="none" aria-hidden="true">
      {/* Rounded purple squircle */}
      <rect x="56" y="20" width="88" height="88" rx="22" fill="#7C3AED" />

      {/* Geometric 'in' monogram */}
      <circle cx="79.5" cy="46.5" r="5" fill="#FFFFFF" />
      <rect x="74.5" y="55" width="10" height="27" rx="2.2" fill="#FFFFFF" />
      <path
        d="M91.5 82V55H100.5V59.2C102.5 56.1 105.9 54.2 110.2 54.2C116.8 54.2 121 58.6 121 66.1V82H111.5V67.6C111.5 63.7 109.5 61.6 106.2 61.6C102.7 61.6 101 63.9 101 68V82H91.5Z"
        fill="#FFFFFF"
      />

      {/* Overlapping circular slate-ring lavender medallion */}
      <circle
        cx="138"
        cy="96"
        r="19"
        fill="#C4B5FD"
        stroke="#71717A"
        strokeWidth="3.5"
      />
    </svg>
  );
}

function BlogsLogo() {
  return (
    <svg viewBox="0 0 200 130" className="h-[84px] w-full max-w-[144px]" fill="none" aria-hidden="true">
      {/* Main light editorial article surface */}
      <rect
        x="44"
        y="23"
        width="112"
        height="84"
        rx="5"
        fill="#F5F3FF"
        className="stroke-[#E2E0F5] dark:stroke-transparent"
        strokeWidth="1.5"
      />

      {/* Left pastel lavender rail */}
      <path
        d="M49 23H73V107H49C46.2386 107 44 104.761 44 102V28C44 25.2386 46.2386 23 49 23Z"
        fill="#DDD6FE"
      />
      <circle cx="58.5" cy="39" r="5.5" fill="#7C3AED" />

      {/* Editorial title & paragraph bars */}
      <rect x="83" y="34" width="60" height="7" rx="3.5" fill="#7C3AED" />
      <rect x="83" y="47" width="46" height="5" rx="2.5" fill="#C4B5FD" />

      <rect x="83" y="67" width="38" height="7" rx="3.5" fill="#7C3AED" />
      <rect x="83" y="80" width="56" height="5" rx="2.5" fill="#C4B5FD" />
      <rect x="83" y="91" width="42" height="5" rx="2.5" fill="#DDD6FE" />
    </svg>
  );
}

function NewsletterLogo() {
  return (
    <svg viewBox="0 0 200 130" className="h-[84px] w-full max-w-[144px]" fill="none" aria-hidden="true">
      {/* Left motion dashes */}
      <rect x="38" y="59" width="11" height="4" rx="2" fill="#7C3AED" />
      <rect x="33" y="69" width="16" height="4" rx="2" fill="#7C3AED" />

      {/* Soft lavender envelope body */}
      <rect x="56" y="33" width="88" height="64" rx="10" fill="#C4B5FD" />
      <path d="M59 94L100 66L141 94" fill="#DDD6FE" opacity="0.55" />
      <path d="M58 36L100 68L142 36" fill="#EDE9FE" opacity="0.82" />
      <path
        d="M58 36L100 68L142 36"
        stroke="#7C3AED"
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Top-right burst rays */}
      <line x1="142" y1="26" x2="146" y2="20" stroke="#7C3AED" strokeWidth="3.2" strokeLinecap="round" />
      <line x1="149" y1="32" x2="156" y2="29" stroke="#7C3AED" strokeWidth="3.2" strokeLinecap="round" />
      <line x1="150" y1="40" x2="157" y2="41" stroke="#7C3AED" strokeWidth="3.2" strokeLinecap="round" />

      {/* Right sparkle accent */}
      <HubSparkle cx={157} cy={67} r={7.5} />
    </svg>
  );
}

function WritingKnowledgeLogo() {
  return (
    <svg viewBox="0 0 200 130" className="h-[84px] w-full max-w-[144px]" fill="none" aria-hidden="true">
      {/* Stacked neutral backing sheet */}
      <rect
        x="63"
        y="26"
        width="84"
        height="84"
        rx="16"
        className="fill-slate-300 dark:fill-[#B4B6C2]"
      />
      {/* Front pastel lavender knowledge card */}
      <rect
        x="53"
        y="19"
        width="84"
        height="84"
        rx="16"
        fill="#DDD6FE"
        className="stroke-[#C4B5FD]/70 dark:stroke-transparent"
        strokeWidth="1.5"
      />
      {/* Bold violet top header pill */}
      <rect x="62" y="28" width="66" height="14" rx="7" fill="#7C3AED" />
    </svg>
  );
}

function WtrSubscribersLogo() {
  return (
    <svg viewBox="0 0 200 130" className="h-[84px] w-full max-w-[144px]" fill="none" aria-hidden="true">
      {/* Back-left purple subscriber circle */}
      <AvatarMedallion cx={77} cy={52} r={24} bgFill="#7C3AED" bustFill="#F5F3FF" />
      {/* Back-right lavender subscriber circle with deep purple rim */}
      <AvatarMedallion
        cx={121}
        cy={46}
        r={25}
        bgFill="#C4B5FD"
        bustFill="#F5F3FF"
        ringColor="#5B21B6"
        ringWidth={3.5}
      />
      {/* Front-center subscriber circle with clean canvas cutout ring */}
      <AvatarMedallion
        cx={102}
        cy={80}
        r={24}
        bgFill="#7C3AED"
        bustFill="#FFFFFF"
        outerClassName="stroke-[#F9FAFB] dark:stroke-[#09090B]"
        outerStrokeWidth={4}
      />
    </svg>
  );
}

const BUILDING_WINDOWS = [
  { x: 103, y: 31 },
  { x: 124, y: 31 },
  { x: 103, y: 46 },
  { x: 124, y: 46 },
  { x: 103, y: 61 },
  { x: 124, y: 61 },
  { x: 103, y: 76 },
  { x: 124, y: 76 },
];

function CompanyCareersLogo() {
  return (
    <svg viewBox="0 0 200 130" className="h-[84px] w-full max-w-[144px]" fill="none" aria-hidden="true">
      {/* Four-point top-left sparkle */}
      <HubSparkle cx={65} cy={36} r={9.5} />

      {/* Lavender office building tower */}
      <rect x="94" y="21" width="52" height="88" rx="8" fill="#C4B5FD" />
      {BUILDING_WINDOWS.map((win) => (
        <rect key={`${win.x}-${win.y}`} x={win.x} y={win.y} width="12" height="9" rx="2" fill="#6D28D9" />
      ))}
      <rect x="115" y="92" width="11" height="17" rx="2" fill="#6D28D9" />

      {/* Overlapping purple careers briefcase */}
      <path
        d="M71 64V58C71 55.2386 73.2386 53 76 53H88C90.7614 53 93 55.2386 93 58V64"
        stroke="#6D28D9"
        strokeWidth="4.5"
        strokeLinecap="round"
      />
      <rect
        x="52"
        y="64"
        width="60"
        height="45"
        rx="9"
        fill="#6D28D9"
        className="stroke-[#F9FAFB] dark:stroke-[#09090B]"
        strokeWidth="3.5"
      />
      <rect x="52" y="64" width="60" height="22" rx="9" fill="#7C3AED" />
      <rect x="78" y="81" width="8" height="9" rx="2.5" fill="#FFFFFF" />
    </svg>
  );
}

const CREATE_AND_PUBLISH_CARDS: HubCardItem[] = [
  {
    id: "workspace-tools",
    label: "Content Workspace",
    href: "/social-intelligence/tools",
    logo: <ContentWorkspaceLogo />,
  },
  {
    id: "linkedin-studio",
    label: "LinkedIn Studio",
    href: "/social-intelligence/create-post",
    logo: <LinkedInStudioLogo />,
  },
  {
    id: "blogs",
    label: "Blogs",
    href: "/blog-intelligence/create-blog",
    logo: <BlogsLogo />,
  },
  {
    id: "newsletter",
    label: "Newsletter",
    href: "/blog-intelligence/create-newsletter",
    logo: <NewsletterLogo />,
  },
  {
    id: "writing-knowledge",
    label: "Writing Knowledge",
    href: "/writing-knowledge",
    logo: <WritingKnowledgeLogo />,
  },
  {
    id: "wtr-subscribers",
    label: "WTR Subscribers",
    href: "/subscribers",
    logo: <WtrSubscribersLogo />,
  },
  {
    id: "company-manager",
    label: "Company & Careers",
    href: "/company",
    logo: <CompanyCareersLogo />,
  },
  {
    id: "newsroom",
    label: "Newsroom",
    href: "/newsroom",
    logo: (
      <svg viewBox="0 0 200 130" className="h-[84px] w-full max-w-[144px]" fill="none" aria-hidden="true">
        <rect x="42" y="22" width="116" height="86" rx="12" fill="#F5F3FF" className="stroke-[#E2E0F5] dark:stroke-transparent" strokeWidth="1.5" />
        <rect x="54" y="34" width="44" height="32" rx="6" fill="#6D28D9" />
        <rect x="106" y="35" width="40" height="7" rx="3.5" fill="#7C3AED" />
        <rect x="106" y="47" width="32" height="5" rx="2.5" fill="#C4B5FD" />
        <rect x="106" y="57" width="36" height="5" rx="2.5" fill="#DDD6FE" />
        <rect x="54" y="75" width="92" height="6" rx="3" fill="#C4B5FD" />
        <rect x="54" y="87" width="68" height="6" rx="3" fill="#DDD6FE" />
      </svg>
    ),
  },
  {
    id: "podcast",
    label: "Podcast",
    href: "/podcast",
    logo: (
      <svg viewBox="0 0 200 130" className="h-[84px] w-full max-w-[144px]" fill="none" aria-hidden="true">
        <rect x="44" y="22" width="112" height="86" rx="16" fill="#F5F3FF" className="stroke-[#E2E0F5] dark:stroke-transparent" strokeWidth="1.5" />
        <rect x="86" y="34" width="28" height="44" rx="14" fill="#6D28D9" />
        <path d="M74 60C74 74.3594 85.6406 86 100 86C114.359 86 126 74.3594 126 60" stroke="#7C3AED" strokeWidth="5" strokeLinecap="round" />
        <line x1="100" y1="86" x2="100" y2="96" stroke="#7C3AED" strokeWidth="5" strokeLinecap="round" />
        <line x1="86" y1="96" x2="114" y2="96" stroke="#C4B5FD" strokeWidth="5" strokeLinecap="round" />
        <path d="M62 48C58 55 58 65 62 72" stroke="#C4B5FD" strokeWidth="3.5" strokeLinecap="round" />
        <path d="M138 48C142 55 142 65 138 72" stroke="#C4B5FD" strokeWidth="3.5" strokeLinecap="round" />
      </svg>
    ),
  },
];

export function CreatePublishHub() {
  return (
    <WorkspaceHubGrid
      title="Studio"
      subtitle="Pick a workspace that you want to start with."
      ariaLabel="Studio workspaces"
      items={CREATE_AND_PUBLISH_CARDS}
    />
  );
}
