import Link from "next/link";
import { ArrowLeft } from "lucide-react";

type CreatePublishBackLinkProps = {
  href?: string;
  label?: string;
  className?: string;
};

export function CreatePublishBackLink({
  href = "/create-publish",
  label = "Studio",
  className = "",
}: CreatePublishBackLinkProps) {
  return (
    <Link
      href={href}
      className={`inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 shadow-[0_1px_2px_rgba(15,23,42,0.02)] transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 ${className}`}
    >
      <ArrowLeft size={13} aria-hidden="true" />
      <span>{label}</span>
    </Link>
  );
}
