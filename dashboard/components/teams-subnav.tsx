"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Activity, BarChart3, FolderKanban, ShieldCheck } from "lucide-react";
import { CreatePublishBackLink } from "@/components/create-publish-back-link";

type TeamsPageHeaderProps = {
  title: string;
  description?: string;
  isAdmin?: boolean;
  actions?: ReactNode;
};

type SubTabItem = {
  id: string;
  label: string;
  href: string;
  icon: typeof FolderKanban;
  adminOnly?: boolean;
};

const TEAMS_SUBTABS: SubTabItem[] = [
  { id: "collections", label: "Collections", href: "/collections", icon: FolderKanban },
  { id: "analytics", label: "Analytics", href: "/team/analytics", icon: BarChart3 },
  { id: "activity", label: "Activity", href: "/activity", icon: Activity },
  { id: "admin", label: "Team Admin", href: "/team", icon: ShieldCheck, adminOnly: true },
];

export function TeamsPageHeader({
  title,
  description,
  isAdmin = false,
  actions,
}: TeamsPageHeaderProps) {
  const pathname = usePathname() || "";
  const tabs = TEAMS_SUBTABS.filter((item) => !item.adminOnly || isAdmin);

  return (
    <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-2.5 dark:border-zinc-800">
      <div className="flex flex-wrap items-center gap-2.5">
        <CreatePublishBackLink href="/teams" label="Teams" className="py-1" />
        <h1
          title={description}
          className="text-[15px] font-semibold tracking-tight text-slate-900 dark:text-zinc-100"
        >
          {title}
        </h1>
        <span aria-hidden="true" className="hidden h-4 w-px bg-slate-200 dark:bg-zinc-800 sm:block" />
        <nav aria-label="Teams sections" className="flex flex-wrap items-center gap-1">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = pathname === tab.href;
            return (
              <Link
                key={tab.id}
                href={tab.href}
                aria-current={active ? "page" : undefined}
                className={`inline-flex h-7.5 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                  active
                    ? "border-indigo-200/90 bg-[#EEF2FF] text-[#4F46E5] dark:border-indigo-500/35 dark:bg-indigo-500/15 dark:text-indigo-300"
                    : "border-transparent text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100"
                }`}
              >
                <Icon size={12.5} aria-hidden="true" />
                <span>{tab.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}
