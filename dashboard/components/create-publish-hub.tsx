"use client";

import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";

type HubItem = {
  id: string;
  label: string;
  href: string;
  logo: ReactNode;
};

function ContentWorkspaceLogo() {
  return (
    <svg
      viewBox="0 0 200 130"
      className="h-28 w-full max-w-[184px] drop-shadow-[0_8px_16px_rgba(79,70,229,0.14)]"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="cw-indigo" x1="44" y1="20" x2="92" y2="108" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#6366F1" />
          <stop offset="100%" stopColor="#4338CA" />
        </linearGradient>
        <linearGradient id="cw-teal" x1="98" y1="20" x2="154" y2="61" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#2DD4BF" />
          <stop offset="100%" stopColor="#0D9488" />
        </linearGradient>
        <linearGradient id="cw-amber" x1="98" y1="67" x2="154" y2="108" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FBBF24" />
          <stop offset="100%" stopColor="#F97316" />
        </linearGradient>
        <linearGradient id="cw-rose" x1="132" y1="70" x2="170" y2="108" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FB7185" />
          <stop offset="100%" stopColor="#E11D48" />
        </linearGradient>
      </defs>

      {/* Left vertical studio sidebar/plan tile */}
      <rect x="44" y="20" width="48" height="88" rx="14" fill="url(#cw-indigo)" />
      <rect x="54" y="34" width="28" height="6" rx="3" fill="#FFFFFF" />
      <rect x="54" y="46" width="20" height="5" rx="2.5" fill="rgba(255,255,255,0.65)" />
      <rect x="54" y="57" width="24" height="5" rx="2.5" fill="rgba(255,255,255,0.45)" />
      <rect x="54" y="76" width="28" height="18" rx="6" fill="rgba(255,255,255,0.18)" />
      <circle cx="62" cy="85" r="3" fill="#5EEAD4" />
      <rect x="68" y="83" width="10" height="4" rx="2" fill="#FFFFFF" />

      {/* Top-right teal calendar/workflow tile */}
      <rect x="98" y="20" width="56" height="41" rx="13" fill="url(#cw-teal)" />
      <rect x="110" y="32" width="32" height="5" rx="2.5" fill="#FFFFFF" />
      <rect x="110" y="42" width="14" height="8" rx="3" fill="rgba(255,255,255,0.85)" />
      <rect x="128" y="42" width="14" height="8" rx="3" fill="rgba(255,255,255,0.45)" />

      {/* Bottom-right amber spark tile */}
      <rect x="98" y="67" width="56" height="41" rx="13" fill="url(#cw-amber)" />
      <path
        d="M122 76.5L124.4 83.1L131 85.5L124.4 87.9L122 94.5L119.6 87.9L113 85.5L119.6 83.1L122 76.5Z"
        fill="#FFFFFF"
      />

      {/* Crisp floating rose wrench badge */}
      <circle cx="151" cy="90" r="19" fill="url(#cw-rose)" stroke="#FAFAFC" strokeWidth="4.5" />
      <path
        d="M156.2 83.6C154.4 83 152.4 83.4 151 84.8C149.7 86.1 149.3 88 149.8 89.7L143.8 95.7C143 96.5 143 97.7 143.8 98.5C144.6 99.3 145.8 99.3 146.6 98.5L152.6 92.5C154.3 93 156.2 92.6 157.5 91.3C158.9 89.9 159.3 87.9 158.7 86.1L155.4 89.4L152.9 86.9L156.2 83.6Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}

function LinkedInStudioLogo() {
  return (
    <svg
      viewBox="0 0 200 130"
      className="h-28 w-full max-w-[184px] drop-shadow-[0_8px_16px_rgba(10,102,194,0.16)]"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="li-bg" x1="50" y1="18" x2="146" y2="112" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0284C7" />
          <stop offset="50%" stopColor="#0A66C2" />
          <stop offset="100%" stopColor="#1D4ED8" />
        </linearGradient>
        <linearGradient id="li-pen" x1="120" y1="54" x2="164" y2="106" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FBBF24" />
          <stop offset="100%" stopColor="#F97316" />
        </linearGradient>
      </defs>

      {/* Subtle shadow offset accent */}
      <rect x="59" y="25" width="88" height="88" rx="22" fill="#BFDBFE" />

      {/* Main LinkedIn squircle */}
      <rect x="51" y="17" width="88" height="88" rx="22" fill="url(#li-bg)" />
      <rect x="51.75" y="17.75" width="86.5" height="86.5" rx="21.25" stroke="rgba(255,255,255,0.28)" strokeWidth="1.5" />

      {/* Geometric 'in' monogram */}
      <circle cx="75.5" cy="44" r="5" fill="#FFFFFF" />
      <rect x="71" y="53" width="9" height="27" rx="2.5" fill="#FFFFFF" />
      <path
        d="M87 80V53H95.5V57.2C97.4 54.2 100.7 52.3 104.8 52.3C111.4 52.3 115.5 56.5 115.5 63.7V80H106.5V65.4C106.5 61.6 104.5 59.6 101.3 59.6C97.9 59.6 96 61.8 96 65.8V80H87Z"
        fill="#FFFFFF"
      />

      {/* Crisp floating pen badge */}
      <circle cx="136" cy="92" r="21" fill="url(#li-pen)" stroke="#FAFAFC" strokeWidth="4.5" />
      <path
        d="M128.5 99.5L130.1 93.4L140.4 83.1C141.2 82.3 142.5 82.3 143.3 83.1L145.9 85.7C146.7 86.5 146.7 87.8 145.9 88.6L135.6 98.9L128.5 99.5Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}

function DraftStudioLogo() {
  return (
    <svg
      viewBox="0 0 200 130"
      className="h-28 w-full max-w-[184px] drop-shadow-[0_8px_16px_rgba(124,58,237,0.14)]"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="ds-back" x1="46" y1="20" x2="128" y2="108" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#8B5CF6" />
          <stop offset="100%" stopColor="#4F46E5" />
        </linearGradient>
        <linearGradient id="ds-head" x1="72" y1="30" x2="144" y2="48" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#EC4899" />
          <stop offset="100%" stopColor="#7C3AED" />
        </linearGradient>
        <linearGradient id="ds-nib" x1="126" y1="54" x2="162" y2="110" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FBBF24" />
          <stop offset="100%" stopColor="#F97316" />
        </linearGradient>
      </defs>

      {/* Tilted indigo back sheet */}
      <rect
        x="48"
        y="22"
        width="82"
        height="88"
        rx="16"
        transform="rotate(-8 89 66)"
        fill="url(#ds-back)"
      />

      {/* Crisp front sheet */}
      <rect
        x="62"
        y="19"
        width="88"
        height="92"
        rx="16"
        fill="#FFFFFF"
        stroke="#E2E8F0"
        strokeWidth="2"
      />

      {/* Vibrant top ribbon */}
      <rect x="74" y="31" width="64" height="16" rx="6" fill="url(#ds-head)" />
      <rect x="74" y="55" width="54" height="6" rx="3" fill="#CBD5E1" />
      <rect x="74" y="66" width="42" height="6" rx="3" fill="#E2E8F0" />
      <rect x="74" y="77" width="48" height="6" rx="3" fill="#E2E8F0" />
      <rect x="74" y="90" width="28" height="8" rx="4" fill="#06B6D4" />

      {/* Razor-sharp diamond pen nib */}
      <g transform="translate(144 84) rotate(24)">
        <path
          d="M0 -24L16 2L10 20H-10L-16 2L0 -24Z"
          fill="url(#ds-nib)"
          stroke="#FAFAFC"
          strokeWidth="4.5"
          strokeLinejoin="round"
        />
        <line x1="0" y1="-20" x2="0" y2="0" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" />
        <circle cx="0" cy="3" r="3" fill="#FFFFFF" />
      </g>
    </svg>
  );
}

function WritingKnowledgeLogo() {
  return (
    <svg
      viewBox="0 0 200 130"
      className="h-28 w-full max-w-[184px] drop-shadow-[0_8px_16px_rgba(13,148,136,0.12)]"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="wk-left" x1="38" y1="36" x2="100" y2="110" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#14B8A6" />
          <stop offset="100%" stopColor="#059669" />
        </linearGradient>
        <linearGradient id="wk-right" x1="100" y1="36" x2="162" y2="110" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#6366F1" />
          <stop offset="100%" stopColor="#7C3AED" />
        </linearGradient>
        <linearGradient id="wk-gem" x1="84" y1="12" x2="116" y2="48" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FDE047" />
          <stop offset="55%" stopColor="#F59E0B" />
          <stop offset="100%" stopColor="#EC4899" />
        </linearGradient>
      </defs>

      {/* Left emerald cover */}
      <path
        d="M100 44C84 36 52 36 38 43V106C52 99 84 99 100 107V44Z"
        fill="url(#wk-left)"
      />
      {/* Right indigo cover */}
      <path
        d="M100 44C116 36 148 36 162 43V106C148 99 116 99 100 107V44Z"
        fill="url(#wk-right)"
      />

      {/* Crisp inner white pages */}
      <path
        d="M98 46C85 40 58 40 45 46V98C58 92 85 92 98 98V46Z"
        fill="#FFFFFF"
        opacity="0.94"
      />
      <path
        d="M102 46C115 40 142 40 155 46V98C142 92 115 92 102 98V46Z"
        fill="#FFFFFF"
        opacity="0.94"
      />

      {/* Clean knowledge lines */}
      <rect x="54" y="57" width="32" height="5" rx="2.5" fill="#14B8A6" />
      <rect x="54" y="67" width="26" height="5" rx="2.5" fill="#99F6E4" />
      <rect x="54" y="77" width="30" height="5" rx="2.5" fill="#5EEAD4" />

      <rect x="114" y="57" width="32" height="5" rx="2.5" fill="#6366F1" />
      <rect x="114" y="67" width="26" height="5" rx="2.5" fill="#DDD6FE" />
      <rect x="114" y="77" width="30" height="5" rx="2.5" fill="#A5B4FC" />

      {/* Crisp bookmark tab */}
      <path d="M95 98H105V117L100 112L95 117V98Z" fill="#F59E0B" />

      {/* Faceted crystal spark above spine */}
      <path
        d="M100 11L106.5 23.5L119 30L106.5 36.5L100 49L93.5 36.5L81 30L93.5 23.5L100 11Z"
        fill="url(#wk-gem)"
        stroke="#FAFAFC"
        strokeWidth="3.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function WtrSubscribersLogo() {
  return (
    <svg
      viewBox="0 0 200 130"
      className="h-28 w-full max-w-[184px] drop-shadow-[0_8px_16px_rgba(249,115,22,0.14)]"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="ws-card" x1="62" y1="20" x2="138" y2="74" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#10B981" />
          <stop offset="100%" stopColor="#06B6D4" />
        </linearGradient>
        <linearGradient id="ws-env" x1="44" y1="48" x2="156" y2="114" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F97316" />
          <stop offset="100%" stopColor="#E11D48" />
        </linearGradient>
        <linearGradient id="ws-badge" x1="130" y1="14" x2="162" y2="46" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#6366F1" />
          <stop offset="100%" stopColor="#4F46E5" />
        </linearGradient>
      </defs>

      {/* Rising dispatch card */}
      <rect x="60" y="22" width="80" height="58" rx="12" fill="url(#ws-card)" />
      <rect x="72" y="34" width="38" height="5.5" rx="2.75" fill="#FFFFFF" />
      <rect x="72" y="44" width="54" height="5" rx="2.5" fill="rgba(255,255,255,0.65)" />

      {/* Envelope body */}
      <rect x="44" y="49" width="112" height="63" rx="15" fill="url(#ws-env)" stroke="#FAFAFC" strokeWidth="3.5" />

      {/* Crisp geometric V-crease & lower highlight flap */}
      <path
        d="M49 107L100 73L151 107"
        fill="rgba(255,255,255,0.14)"
      />
      <path
        d="M50 55L94.8 82.4C98 84.3 102 84.3 105.2 82.4L150 55"
        stroke="rgba(255,255,255,0.88)"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Indigo verified subscriber pulse badge */}
      <circle cx="146" cy="29" r="15" fill="url(#ws-badge)" stroke="#FAFAFC" strokeWidth="4" />
      <path
        d="M140.5 29L144.2 32.7L152 24.9"
        stroke="#FFFFFF"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CompanyCareersLogo() {
  return (
    <svg
      viewBox="0 0 200 130"
      className="h-28 w-full max-w-[184px] drop-shadow-[0_8px_16px_rgba(79,70,229,0.14)]"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="cc-left" x1="40" y1="50" x2="84" y2="110" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#14B8A6" />
          <stop offset="100%" stopColor="#059669" />
        </linearGradient>
        <linearGradient id="cc-main" x1="74" y1="22" x2="142" y2="110" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4F46E5" />
          <stop offset="100%" stopColor="#2563EB" />
        </linearGradient>
        <linearGradient id="cc-badge" x1="124" y1="22" x2="164" y2="62" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FBBF24" />
          <stop offset="100%" stopColor="#EA580C" />
        </linearGradient>
      </defs>

      {/* Ground hairline */}
      <rect x="34" y="108" width="132" height="5" rx="2.5" fill="#CBD5E1" />

      {/* Left emerald wing */}
      <rect x="42" y="52" width="42" height="56" rx="10" fill="url(#cc-left)" />
      <rect x="51" y="64" width="16" height="5.5" rx="2.75" fill="rgba(255,255,255,0.8)" />
      <rect x="51" y="75" width="16" height="5.5" rx="2.75" fill="rgba(255,255,255,0.55)" />
      <rect x="51" y="86" width="16" height="5.5" rx="2.75" fill="rgba(255,255,255,0.8)" />

      {/* Main indigo tower */}
      <rect x="74" y="24" width="66" height="84" rx="13" fill="url(#cc-main)" stroke="#FAFAFC" strokeWidth="3.5" />
      <rect x="86" y="35" width="42" height="7" rx="3.5" fill="#38BDF8" />
      <rect x="86" y="50" width="18" height="8" rx="3" fill="#E0E7FF" />
      <rect x="110" y="50" width="18" height="8" rx="3" fill="#FFFFFF" />
      <rect x="86" y="64" width="18" height="8" rx="3" fill="#FFFFFF" />
      <rect x="110" y="64" width="18" height="8" rx="3" fill="#E0E7FF" />

      {/* Entrance portal */}
      <path d="M99 108V88C99 84.7 101.7 82 105 82H109C112.3 82 115 84.7 115 88V108H99Z" fill="#FBBF24" />

      {/* Careers amber briefcase badge */}
      <circle cx="146" cy="40" r="20" fill="url(#cc-badge)" stroke="#FAFAFC" strokeWidth="4.5" />
      <path
        d="M140.5 34.5V32.5C140.5 31.4 141.4 30.5 142.5 30.5H149.5C150.6 30.5 151.5 31.4 151.5 32.5V34.5"
        stroke="#FFFFFF"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <rect x="135" y="34.5" width="22" height="14" rx="3.5" fill="#FFFFFF" />
      <rect x="143.5" y="39.5" width="5" height="3.5" rx="1.2" fill="#EA580C" />
    </svg>
  );
}

const CREATE_AND_PUBLISH_CARDS: HubItem[] = [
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
    id: "draft-studio",
    label: "Draft Studio",
    href: "/blog-intelligence/draft",
    logo: <DraftStudioLogo />,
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
];

export function CreatePublishHub() {
  return (
    <div className="min-h-screen bg-[#F9FAFB] px-4 py-7 sm:px-6 lg:px-10">
      <div className="mx-auto max-w-[1100px] space-y-6">
        <header className="space-y-1 border-b border-slate-200/80 pb-4">
          <h1 className="text-[22px] font-semibold tracking-tight text-slate-900">
            Create &amp; Publish
          </h1>
          <p className="text-xs text-slate-500 sm:text-[13px]">
            Pick a workspace that you want to start with.
          </p>
        </header>

        <section
          aria-label="Create and Publish workspaces"
          className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 lg:gap-5"
        >
          {CREATE_AND_PUBLISH_CARDS.map((card) => (
            <Link
              key={card.id}
              href={card.href}
              className="group flex flex-col overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-all duration-150 ease-out hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-[0_8px_20px_-6px_rgba(15,23,42,0.10)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 focus-visible:ring-offset-2 motion-reduce:transition-none motion-reduce:hover:translate-y-0"
            >
              <div className="relative flex h-44 items-center justify-center overflow-hidden border-b border-slate-100 bg-[#FAFAFC] p-5">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] [background-size:16px_16px] opacity-35 [mask-image:radial-gradient(circle_at_center,black_35%,transparent_80%)]"
                />
                <div className="relative flex w-full items-center justify-center transition-transform duration-200 ease-out group-hover:scale-[1.04] motion-reduce:transition-none motion-reduce:group-hover:scale-100">
                  {card.logo}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 bg-white px-4.5 py-3.5">
                <span className="text-[13.5px] font-semibold tracking-tight text-slate-900">
                  {card.label}
                </span>
                <ArrowUpRight
                  size={15}
                  strokeWidth={2}
                  aria-hidden="true"
                  className="shrink-0 text-slate-300 transition-all duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-slate-700"
                />
              </div>
            </Link>
          ))}
        </section>
      </div>
    </div>
  );
}
