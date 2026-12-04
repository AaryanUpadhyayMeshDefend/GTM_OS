"use client";

import { useState } from "react";
import { signIn } from "next-auth/react";
import { ArrowRight, LoaderCircle } from "lucide-react";

export function LoginButton() {
  const [pending, setPending] = useState(false);

  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => {
        setPending(true);
        void signIn("microsoft-entra-id", { redirectTo: "/" });
      }}
      className="group flex h-12 w-full items-center justify-between rounded-xl border border-neutral-900 bg-neutral-950 px-4 text-sm font-semibold text-white transition-all duration-200 hover:-translate-y-0.5 hover:border-[#f97316] hover:bg-[#f97316] hover:shadow-lg hover:shadow-[#f97316]/25 active:translate-y-0 disabled:cursor-wait disabled:opacity-75 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:border-[#f97316] dark:hover:bg-[#f97316]"
    >
      <span className="flex items-center gap-3">
        <span className="grid size-4 grid-cols-2 gap-0.5" aria-hidden="true">
          <span className="bg-white" />
          <span className="bg-white/80" />
          <span className="bg-white/80" />
          <span className="bg-white" />
        </span>
        <span>{pending ? "Signing in…" : "Continue with Microsoft"}</span>
      </span>
      {pending ? (
        <LoaderCircle size={16} className="animate-spin text-white" />
      ) : (
        <ArrowRight size={16} className="transition-transform duration-200 group-hover:translate-x-1" />
      )}
    </button>
  );
}
