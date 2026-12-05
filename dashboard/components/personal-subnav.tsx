"use client";

import type { ReactNode } from "react";
import { CreatePublishBackLink } from "@/components/create-publish-back-link";

type PersonalPageHeaderProps = {
  title: string;
  tabs?: ReactNode;
  actions?: ReactNode;
};

export function PersonalPageHeader({ title, tabs, actions }: PersonalPageHeaderProps) {
  return (
    <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-2.5 dark:border-zinc-800">
      <div className="flex flex-wrap items-center gap-2.5">
        <CreatePublishBackLink href="/teams#personal" label="Personal" className="py-1" />
        <h1 className="text-[15px] font-semibold tracking-tight text-slate-900 dark:text-zinc-100">
          {title}
        </h1>
        {tabs && (
          <>
            <span aria-hidden="true" className="hidden h-4 w-px bg-slate-200 dark:bg-zinc-800 sm:block" />
            {tabs}
          </>
        )}
      </div>

      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}
