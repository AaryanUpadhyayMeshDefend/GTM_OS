import Link from "next/link";
import { ArrowLeft } from "lucide-react";

export function CreatePublishBackLink({ className = "" }: { className?: string }) {
  return (
    <Link
      href="/create-publish"
      className={`inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 shadow-[0_1px_2px_rgba(15,23,42,0.02)] transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 ${className}`}
    >
      <ArrowLeft size={13} aria-hidden="true" />
      <span>Create &amp; Publish</span>
    </Link>
  );
}
