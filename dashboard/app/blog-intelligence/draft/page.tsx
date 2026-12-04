"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { CreatePublishBackLink } from "@/components/create-publish-back-link";
import { useSearchParams } from "next/navigation";
import {
  ArrowRight,
  Bookmark,
  FileText,
  Mail,
  MessageSquare,
  PenSquare,
  Sparkles,
} from "lucide-react";
import type { BlogArticle } from "@/lib/blog-types";

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

function DraftStudioChooserContent() {
  const searchParams = useSearchParams();
  const refParam = searchParams.get("ref") || "";
  const selectedIds = refParam
    ? refParam.split(",").map((id) => id.trim()).filter(Boolean)
    : [];
  const refQuery = selectedIds.length > 0 ? `?ref=${encodeURIComponent(selectedIds.join(","))}` : "";

  const [savedCount, setSavedCount] = useState<number | null>(null);
  const [totalArticles, setTotalArticles] = useState<number | null>(null);
  const [draftCount, setDraftCount] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([
      fetchJson<{ articles: BlogArticle[] }>("/api/blog-intelligence/articles").catch(() => ({
        articles: [] as BlogArticle[],
      })),
      fetchJson<{ drafts: Array<{ id: string }> }>("/api/blog-intelligence/drafts").catch(() => ({
        drafts: [] as Array<{ id: string }>,
      })),
    ]).then(([articlesRes, draftsRes]) => {
      if (!active) return;
      const articles = articlesRes.articles || [];
      setTotalArticles(articles.length);
      setSavedCount(articles.filter((a) => a.is_saved).length);
      setDraftCount((draftsRes.drafts || []).length);
    });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="min-h-screen bg-[#F9FAFB] px-4 py-6 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1440px] space-y-6">
        <header className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200/80 pb-4">
          <div>
            <CreatePublishBackLink className="mb-2" />
            <h1 className="text-[22px] font-semibold tracking-tight text-slate-900">
              Draft Studio
            </h1>
            <p className="mt-0.5 max-w-2xl text-xs leading-relaxed text-slate-500">
              Choose whether to draft a long-form blog post or compile a newsletter digest from your saved research and created articles.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {selectedIds.length > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200/80 bg-[#EEF2FF] px-3 py-1 text-xs font-medium text-[#4F46E5]">
                <Sparkles size={12} className="text-[#4F46E5]" />
                {selectedIds.length} Selected Article{selectedIds.length > 1 ? "s" : ""} Attached
              </span>
            )}
            <Link
              href="/blog-intelligence"
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            >
              <Bookmark size={12} className="text-slate-400" />
              {savedCount === null ? "Loading saved..." : `${savedCount} Saved Blogs`}
            </Link>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-600">
              <FileText size={12} className="text-slate-400" />
              {draftCount === null ? "Loading drafts..." : `${draftCount} Blog Drafts`}
            </span>
          </div>
        </header>

        <section
          aria-label="Draft format chooser"
          className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:pt-2"
        >
          {/* Newsletter Option */}
          <Link
            href={`/blog-intelligence/create-newsletter${refQuery}`}
            className="group relative flex flex-col justify-between rounded-2xl border border-slate-200/85 bg-white p-7 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all hover:border-indigo-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40"
          >
            <div>
              <div className="flex items-start justify-between gap-4">
                <div className="flex size-16 items-center justify-center rounded-2xl border border-indigo-100 bg-[#EEF2FF] text-[#4F46E5] transition-colors group-hover:border-[#4F46E5] group-hover:bg-[#4F46E5] group-hover:text-white">
                  <Mail size={30} strokeWidth={1.75} />
                </div>
                <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-medium text-slate-600">
                  Executive Digest
                </span>
              </div>

              <h2 className="mt-6 text-xl font-semibold tracking-tight text-slate-900">
                Newsletter
              </h2>
              <p className="mt-1 text-xs font-medium text-slate-500">
                From Your Created Blogs · Manual Pad + AI Assistant
              </p>
              <p className="mt-3 text-sm leading-relaxed text-slate-600">
                Build newsletter editions directly from the blogs you created, customize them on the newsletter writing pad, and chat with the AI assistant for subject lines, structure, and help.
              </p>

              <ul className="mt-5 space-y-2 border-t border-slate-100 pt-4 text-xs text-slate-600">
                <li className="flex items-center gap-2">
                  <span className="size-1.5 rounded-full bg-indigo-400" />
                  {draftCount !== null ? `Add any of your ${draftCount} created blogs straight into the newsletter pad` : "Add your created blogs straight into the newsletter pad"}
                </li>
                <li className="flex items-center gap-2">
                  <span className="size-1.5 rounded-full bg-indigo-400" />
                  Live Email HTML preview + interactive AI writing assistant
                </li>
              </ul>
            </div>

            <div className="mt-7 flex items-center justify-between border-t border-slate-100 pt-4">
              <span className="inline-flex items-center gap-2 rounded-lg bg-slate-950 px-3.5 py-2 text-xs font-semibold text-white transition-colors group-hover:bg-slate-800">
                Open Newsletter Composer
                <ArrowRight size={14} className="transition-transform group-hover:translate-x-0.5" />
              </span>
              <span className="text-[11px] text-slate-400">{draftCount ?? 0} drafts ready</span>
            </div>
          </Link>

          {/* Blogs Option */}
          <Link
            href={`/blog-intelligence/create-blog${refQuery}`}
            className="group relative flex flex-col justify-between rounded-2xl border border-slate-200/85 bg-white p-7 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all hover:border-indigo-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40"
          >
            <div>
              <div className="flex items-start justify-between gap-4">
                <div className="flex size-16 items-center justify-center rounded-2xl border border-indigo-100 bg-[#EEF2FF] text-[#4F46E5] transition-colors group-hover:border-[#4F46E5] group-hover:bg-[#4F46E5] group-hover:text-white">
                  <PenSquare size={30} strokeWidth={1.75} />
                </div>
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200/80 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700">
                  <MessageSquare size={11} />
                  Writing Pad + AI Chat
                </span>
              </div>

              <h2 className="mt-6 text-xl font-semibold tracking-tight text-slate-900">
                Blogs
              </h2>
              <p className="mt-1 text-xs font-medium text-slate-500">
                Big-Screen Manual Writing Pad with Saved Research &amp; AI Chat
              </p>
              <p className="mt-3 text-sm leading-relaxed text-slate-600">
                Write your blog yourself on a distraction-free Markdown writing pad while reading full saved blogs side-by-side and chatting with the AI assistant for ideas, angles, and fact checks.
              </p>

              <ul className="mt-5 space-y-2 border-t border-slate-100 pt-4 text-xs text-slate-600">
                <li className="flex items-center gap-2">
                  <span className="size-1.5 rounded-full bg-indigo-400" />
                  Full-width manual editor + instant Markdown preview &amp; saved drafts
                </li>
                <li className="flex items-center gap-2">
                  <span className="size-1.5 rounded-full bg-indigo-400" />
                  Interactive AI research chat (never overwrites your pad)
                </li>
              </ul>
            </div>

            <div className="mt-7 flex items-center justify-between border-t border-slate-100 pt-4">
              <span className="inline-flex items-center gap-2 rounded-lg bg-slate-950 px-3.5 py-2 text-xs font-semibold text-white transition-colors group-hover:bg-slate-800">
                Open Blog Writing Pad
                <ArrowRight size={14} className="transition-transform group-hover:translate-x-0.5" />
              </span>
              <span className="text-[11px] text-slate-400">{totalArticles ?? 0} monitored articles</span>
            </div>
          </Link>
        </section>
      </div>
    </div>
  );
}

export default function DraftStudioChooserPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-50 px-4 py-8 sm:px-6 text-xs text-slate-500">
          Loading Draft Studio...
        </div>
      }
    >
      <DraftStudioChooserContent />
    </Suspense>
  );
}
