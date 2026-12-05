"use client";

import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";

export type HubCardItem = {
  id: string;
  label: string;
  href: string;
  logo: ReactNode;
};

export type WorkspaceHubSection = {
  id?: string;
  title: string;
  subtitle: string;
  ariaLabel: string;
  items: HubCardItem[];
  onCardClick?: (card: HubCardItem) => void;
};

type WorkspaceHubGridProps =
  | {
      sections: WorkspaceHubSection[];
      title?: never;
      subtitle?: never;
      ariaLabel?: never;
      items?: never;
      onCardClick?: never;
    }
  | (WorkspaceHubSection & {
      sections?: never;
    });

export function HubSparkle({
  cx,
  cy,
  r,
  className = "fill-[#8B5CF6]/80 dark:fill-[#DDD6FE]",
}: {
  cx: number;
  cy: number;
  r: number;
  className?: string;
}) {
  return (
    <path
      d={`M${cx} ${cy - r} Q${cx} ${cy} ${cx + r} ${cy} Q${cx} ${cy} ${cx} ${cy + r} Q${cx} ${cy} ${cx - r} ${cy} Q${cx} ${cy} ${cx} ${cy - r} Z`}
      className={className}
    />
  );
}

const CARD_CLASS =
  "group flex flex-col overflow-hidden rounded-xl border border-slate-200/80 bg-transparent text-left transition-all duration-150 ease-out hover:-translate-y-0.5 hover:border-violet-400/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/40 focus-visible:ring-offset-2 motion-reduce:transition-none motion-reduce:hover:translate-y-0 dark:border-zinc-800/85 dark:hover:border-violet-500/45 dark:focus-visible:ring-offset-[#09090B]";

function HubCardInner({ card }: { card: HubCardItem }) {
  return (
    <>
      <div className="flex h-[116px] items-center justify-center border-b border-slate-200/65 bg-transparent p-3 dark:border-zinc-800/75 sm:h-[124px]">
        <div className="flex w-full items-center justify-center transition-transform duration-200 ease-out group-hover:scale-[1.04] motion-reduce:transition-none motion-reduce:group-hover:scale-100">
          {card.logo}
        </div>
      </div>

      <div className="flex w-full items-center justify-between gap-2 bg-transparent px-3.5 py-2.5">
        <span className="min-w-0 truncate text-[12.5px] font-semibold tracking-tight text-slate-900 dark:text-zinc-100 sm:text-[13px]">
          {card.label}
        </span>
        <ArrowUpRight
          size={14}
          strokeWidth={2}
          aria-hidden="true"
          className="shrink-0 text-slate-300 transition-all duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-slate-700 dark:text-zinc-600 dark:group-hover:text-zinc-200"
        />
      </div>
    </>
  );
}

export function WorkspaceHubGrid(props: WorkspaceHubGridProps) {
  const sections: WorkspaceHubSection[] = props.sections ?? [
    {
      id: props.id,
      title: props.title,
      subtitle: props.subtitle,
      ariaLabel: props.ariaLabel,
      items: props.items,
      onCardClick: props.onCardClick,
    },
  ];

  return (
    <div className="min-h-screen bg-[#F9FAFB] px-4 py-4 dark:bg-[#09090B] sm:px-6 sm:py-5 lg:px-8">
      <div className="mx-auto max-w-[1080px] space-y-8">
        {sections.map((section, index) => {
          const HeadingTag = index === 0 ? "h1" : "h2";
          return (
            <div key={section.id ?? section.title} id={section.id} className="space-y-4">
              <header className="space-y-0.5 border-b border-slate-200/80 pb-3 dark:border-zinc-800/85">
                <HeadingTag className="text-[20px] font-semibold tracking-tight text-slate-900 dark:text-zinc-100">
                  {section.title}
                </HeadingTag>
                <p className="text-xs text-slate-500 dark:text-zinc-400">{section.subtitle}</p>
              </header>

              <section
                aria-label={section.ariaLabel}
                className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4"
              >
                {section.items.map((card) =>
                  section.onCardClick && !card.href.startsWith("/") ? (
                    <button
                      key={card.id}
                      type="button"
                      onClick={() => section.onCardClick?.(card)}
                      className={`${CARD_CLASS} cursor-pointer`}
                    >
                      <HubCardInner card={card} />
                    </button>
                  ) : (
                    <Link key={card.id} href={card.href} className={CARD_CLASS}>
                      <HubCardInner card={card} />
                    </Link>
                  ),
                )}
              </section>
            </div>
          );
        })}
      </div>
    </div>
  );
}
