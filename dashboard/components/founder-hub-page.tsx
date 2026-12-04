"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useAppShell } from "@/components/app-shell";
import { DraftClaimChecks } from "@/components/draft-claim-checks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { CurrentUser } from "@/lib/types";
import { draftEvidenceLabel, type DraftReviewFields, draftCounts, matchesDraftStatus, orderDraftVariations, type DraftStatusFilter } from "@/lib/draft-history";
import { ArrowLeft, Check, ChevronDown, ChevronLeft, ChevronRight, Copy, Download, ExternalLink, LoaderCircle, RefreshCw, X } from "lucide-react";

type DraftVariation = DraftReviewFields & { id: string; variation: string; hook: string; text: string; edited_text: string | null; status: string };
type GroundedEvidence = { id: string; claim: string; evidence: string; label: "VERIFIED_INTERNAL" | "VERIFIED_EXTERNAL" | "USER_APPROVED_EXPERIENCE"; source_file: string; source_url: string };
type AuditWarning = { retry_count?: number; evidence_score?: number; spans?: { variation: string; line: string; reason: string; kind: string }[] } | null;
type FounderApproval = {
  run_id: string;
  source_urls: string[];
  grounded_evidence: GroundedEvidence[];
  variations: DraftVariation[];
  evidence_score: number;
  inferred_claims_warning: AuditWarning;
  audit_feedback: string;
  status: string;
  created_at: string;
};
type WeeklyMarketBrief = {
  week_start: string;
  seed_urn: string;
  brief: { core_tension: string; target_persona: string; contrarian_angle: string; source_urns: string[]; source_urls: string[] };
  created_at: string;
};
type HubMetrics = { retrievalMode?: "text" | "vector"; savedFounderPosts?: number; savedKnowledgeChunks?: number; savedVoiceRuleChunks?: number; indexing?: { pending:number; retrying:number }; corpusPosts: number; trackedProfiles: number; founderPosts: number; knowledgeChunks: number; voiceRuleChunks: number; approvedStyleEdits: number; voiceModel: string; auditPassRate: number | null; embeddingConfigured: boolean; draftingConfigured: boolean; draftingBlockers: string[] };
type TraceEntry = { run_id: string; agent_name: string; model_used: string; latency_ms: number; retry_attempt: number; status: "success" | "failed" | "retried"; output_summary: Record<string, unknown>; created_at: string };
type AgentTrace = { runId: string | null; entries: TraceEntry[] };

async function responsePayload(response: Response) {
  const body = await response.text();
  let result: Record<string, unknown> = {};
  try { result = JSON.parse(body) as Record<string, unknown>; }
  catch { throw new Error(`Unexpected server response (${response.status}). Please retry.`); }
  if (!response.ok) throw new Error(typeof result.error === "string" ? result.error : `Request failed (${response.status}).`);
  return result;
}

export function FounderHubPage({ user, embedded = false }: { user: CurrentUser; embedded?: boolean }) {
  const { setUser } = useAppShell();
  const [syncing, setSyncing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [traceOpen, setTraceOpen] = useState(false);
  const [openRun, setOpenRun] = useState("");
  const [activeVariations, setActiveVariations] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState<DraftStatusFilter>("all");
  const [page, setPage] = useState(1);
  const [approvals, setApprovals] = useState<FounderApproval[]>([]);
  const [approvalsLoading, setApprovalsLoading] = useState(true);
  const [approvalsError, setApprovalsError] = useState("");
  const [marketBriefs, setMarketBriefs] = useState<WeeklyMarketBrief[]>([]);
  const [marketBriefsError, setMarketBriefsError] = useState("");
  const [metrics, setMetrics] = useState<HubMetrics | null>(null);
  const [trace, setTrace] = useState<AgentTrace>({ runId: null, entries: [] });
  const [styleChoices, setStyleChoices] = useState<Record<string,boolean>>({});
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [savingDraft, setSavingDraft] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => setUser(user), [setUser, user]);

  const loadApprovals = useCallback(async () => {
    try {
      const result = await responsePayload(await fetch("/api/founder-hub/approvals", { cache: "no-store" }));
      setApprovals(Array.isArray(result.approvals) ? (result.approvals as FounderApproval[]).map((run) => ({ ...run, variations: orderDraftVariations(run.variations) })) : []);
      setApprovalsError("");
    } catch (cause) {
      setApprovalsError(cause instanceof Error ? cause.message : "Could not load approval drafts.");
    } finally { setApprovalsLoading(false); }
  }, []);

  const loadMarketBriefs = useCallback(async () => {
    try {
      const result = await responsePayload(await fetch("/api/founder-hub/market-briefs", { cache: "no-store" }));
      setMarketBriefs(Array.isArray(result.briefs) ? result.briefs as WeeklyMarketBrief[] : []);
      setMarketBriefsError("");
    } catch (cause) { setMarketBriefsError(cause instanceof Error ? cause.message : "Could not load weekly market briefs."); }
  }, []);

  const loadMetricsAndTrace = useCallback(async () => {
    try {
      const [metricResult, traceResult] = await Promise.all([
        fetch("/api/founder-hub/metrics", { cache: "no-store" }).then(responsePayload),
        fetch("/api/founder-hub/trace", { cache: "no-store" }).then(responsePayload),
      ]);
      setMetrics(metricResult as unknown as HubMetrics);
      setTrace({ runId: typeof traceResult.runId === "string" ? traceResult.runId : null, entries: Array.isArray(traceResult.entries) ? traceResult.entries as TraceEntry[] : [] });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not load Voice & Corpus metrics or agent trace."); }
  }, []);

  useEffect(() => {
    void loadApprovals();
    void loadMarketBriefs();
    void loadMetricsAndTrace();
    const timer = window.setInterval(() => { void loadApprovals(); void loadMarketBriefs(); void loadMetricsAndTrace(); }, 12_000);
    return () => window.clearInterval(timer);
  }, [loadApprovals, loadMarketBriefs, loadMetricsAndTrace]);

  async function syncProfiles() {
    setSyncing(true); setNotice(""); setError("");
    try {
      const result = await responsePayload(await fetch("/api/founder-hub/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}", cache: "no-store" }));
      setNotice(`Sync queued for ${String(result.profileCount)} profiles. Maximum Apify cost: $${Number(result.estimatedMaxCostUsd).toFixed(2)}.`);
      void loadMetricsAndTrace();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not queue the Apify sync."); }
    finally { setSyncing(false); }
  }

  async function exportDataset() {
    setExporting(true); setNotice(""); setError("");
    try {
      const result = await responsePayload(await fetch("/api/founder-hub/training-dataset", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}", cache: "no-store" }));
      if (typeof result.jsonl !== "string") throw new Error("The backend returned an invalid JSONL dataset.");
      const blob = new Blob([result.jsonl], { type: "application/x-ndjson" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a"); link.href = url; link.download = `tejas-training-${String(result.jobId)}.jsonl`; link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice(`Exported ${String(result.datasetSize)} writing examples.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "The Tejas JSONL export failed."); }
    finally { setExporting(false); }
  }

  async function copyDraft(draft: DraftVariation) {
    try {
      await navigator.clipboard.writeText(edits[draft.id] ?? draft.edited_text ?? draft.text);
      setNotice(`Variation ${draft.variation} copied to clipboard.`); setError("");
    } catch { setError("Clipboard access was unavailable. Select and copy the draft text manually."); }
  }

  async function reviewDraft(draft: DraftVariation, status: "approved" | "rejected") {
    setSavingDraft(draft.id); setError(""); setNotice("");
    try {
      const editedText = edits[draft.id] ?? draft.edited_text ?? draft.text;
      await responsePayload(await fetch("/api/founder-hub/drafts", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: draft.id, status, ...(status === "approved" ? { editedText, useAsStyle: styleChoices[draft.id] ?? draft.use_as_style ?? false } : {}) }), cache: "no-store",
      }));
      setNotice(status === "approved" ? `Variation ${draft.variation} approved.` : `Variation ${draft.variation} rejected.`);
      await Promise.all([loadApprovals(), loadMetricsAndTrace()]);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save the draft review."); }
    finally { setSavingDraft(""); }
  }

  const filtered = approvals.filter((run) => run.variations.some((draft) => matchesDraftStatus(draft.status, filter)));
  const pageCount = Math.max(1, Math.ceil(filtered.length / 5));
  const currentPage = Math.min(page, pageCount);
  const visible = filtered.slice((currentPage - 1) * 5, currentPage * 5);
  const totals = draftCounts(approvals.flatMap((run) => run.variations));

  return <section className={embedded ? "min-w-0 text-slate-900 dark:text-zinc-100" : "min-h-screen bg-slate-50 dark:bg-[#17171B] px-4 py-5 text-slate-900 dark:text-zinc-100 sm:px-6"}>
    <div className={embedded ? "min-w-0" : "mx-auto max-w-[1400px]"}>
      {!embedded && <header className="mb-4"><Link href="/social-intelligence" className="inline-flex items-center gap-1 text-xs text-slate-600 dark:text-zinc-400"><ArrowLeft size={14} />Back to Social Intelligence</Link><h1 className="mt-3 text-xl font-semibold">Voice &amp; drafts</h1></header>}

      <div className="grid gap-3 sm:grid-cols-3">
        {[{ label: "Collected posts", value: metrics?.corpusPosts, detail: `${metrics?.trackedProfiles ?? 0} monitored profiles` }, { label: "Tejas reference posts", value: metrics?.savedFounderPosts ?? metrics?.founderPosts, detail: `${metrics?.founderPosts ?? 0} ${metrics?.retrievalMode === "text" ? "available" : "indexed"} · ${metrics?.voiceModel ?? "Loading model…"}` }, { label: "Writing examples", value: metrics?.approvedStyleEdits, detail: "Used in future drafts" }].map((item) => <article key={item.label} className="min-w-0 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-4"><h2 className="text-xs text-slate-500 dark:text-zinc-400">{item.label}</h2><p className="mt-2 text-2xl font-semibold tabular-nums">{item.value?.toLocaleString() ?? "—"}</p><p className="mt-1 truncate text-[11px] text-slate-500 dark:text-zinc-400">{item.detail}</p></article>)}
      </div>

      <div className="my-4 flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => void syncProfiles()} disabled={syncing || !metrics?.embeddingConfigured} title="Collect profiles with an Apify cap of $5 per sync; model usage is separate." className="h-8 bg-blue-800 text-xs text-white hover:bg-blue-900">{syncing ? <LoaderCircle size={13} className="animate-spin" /> : <RefreshCw size={13} />}{syncing ? "Queueing…" : "Sync profiles · max $5"}</Button>
        <Button variant="outline" size="sm" onClick={() => void exportDataset()} disabled={exporting} className="h-8 text-xs">{exporting ? <LoaderCircle size={13} className="animate-spin" /> : <Download size={13} />}{exporting ? "Exporting…" : "Export writing examples"}</Button>
        <details className="ml-auto text-xs text-slate-500 dark:text-zinc-400"><summary className="cursor-pointer">Knowledge details</summary><p className="mt-2 max-w-lg leading-5">{metrics?.savedKnowledgeChunks ?? metrics?.knowledgeChunks ?? 0} saved evidence sources · {metrics?.savedVoiceRuleChunks ?? metrics?.voiceRuleChunks ?? 0} saved voice guides. Only examples you explicitly select are reused for writing style. Export downloads JSONL; it does not start model training.{!!metrics?.indexing?.pending && <span className="mt-1 block">Updating knowledge: {metrics.indexing.pending} posts remaining{metrics.indexing.retrying ? ` · ${metrics.indexing.retrying} awaiting retry` : ""}.</span>}</p></details>
      </div>
      {notice && <p role="status" className="mb-3 rounded-md border border-blue-200 dark:border-sky-500/25 bg-blue-50 dark:bg-sky-500/12 px-3 py-2 text-xs text-blue-900 dark:text-sky-200">{notice}</p>}
      {error && <p role="alert" className="mb-3 rounded-md border border-red-200 dark:border-rose-500/25 bg-red-50 dark:bg-rose-500/12 px-3 py-2 text-xs text-red-800 dark:text-rose-300">{error}</p>}
      {metrics && !metrics.draftingConfigured && <p role="alert" className="mb-3 rounded-md border border-amber-200 dark:border-amber-500/25 bg-amber-50 dark:bg-amber-500/12 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">Drafting needs attention: {metrics.draftingBlockers.join(" · ")}</p>}

      <section className="rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114]">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-zinc-800 p-4">
          <div><h2 className="text-sm font-semibold">Draft history</h2><p className="mt-1 text-xs text-slate-500 dark:text-zinc-400">{totals.review} to review · {totals.approved} approved</p></div>
          <div className="flex flex-wrap items-center gap-2"><select aria-label="Filter draft history" value={filter} onChange={(event) => { setFilter(event.target.value as DraftStatusFilter); setPage(1); }} className="h-8 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-xs"><option value="all">All drafts</option><option value="review">Needs review</option><option value="approved">Approved</option><option value="rejected">Rejected</option></select><Button variant="outline" size="sm" onClick={() => void loadApprovals()} className="h-8 text-xs"><RefreshCw size={13} />Refresh</Button></div>
        </header>
        {approvalsError && <p role="alert" className="m-4 rounded-md bg-red-50 dark:bg-rose-500/12 p-3 text-xs text-red-700 dark:text-rose-300">{approvalsError}</p>}
        {approvalsLoading && <p className="p-6 text-center text-xs text-slate-500 dark:text-zinc-400">Loading drafts…</p>}
        {!approvalsLoading && !approvalsError && !visible.length && <p className="p-8 text-center text-xs text-slate-500 dark:text-zinc-400">{approvals.length ? "No drafts match this filter." : "No drafts yet. Generate your first post in Studio."}</p>}
        {visible.map((run) => {
          const counts = draftCounts(run.variations);
          const options = run.variations.filter((draft) => matchesDraftStatus(draft.status, filter));
          const draft = options.find((item) => item.variation === activeVariations[run.run_id]) ?? options[0];
          if (!draft) return null;
          const value = edits[draft.id] ?? draft.edited_text ?? draft.text;
          const notes = (draft.inferred_claims_warning === undefined ? run.inferred_claims_warning : draft.inferred_claims_warning)?.spans?.filter((span) => span.variation === draft.variation) ?? [];
          const isOpen = openRun === run.run_id;
          return <article key={run.run_id} className="border-t border-slate-100 dark:border-zinc-800/70 first:border-t-0">
            <button type="button" onClick={() => setOpenRun(isOpen ? "" : run.run_id)} aria-expanded={isOpen} aria-controls={`history-${run.run_id}`} className="flex w-full items-start gap-3 p-4 text-left hover:bg-slate-50 dark:hover:bg-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-700">
              <ChevronDown size={15} className={`mt-0.5 shrink-0 text-slate-400 dark:text-zinc-500 ${isOpen ? "rotate-180" : ""}`} /><span className="min-w-0 flex-1"><span className="block truncate text-xs font-medium text-slate-800 dark:text-zinc-200">{(run.variations[0]?.edited_text ?? run.variations[0]?.text ?? "Draft run").split(/\r?\n/)[0]}</span><time dateTime={run.created_at} className="mt-1 block text-[11px] text-slate-400 dark:text-zinc-500">{new Date(run.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</time></span><span className="flex shrink-0 flex-wrap justify-end gap-1.5">{counts.review > 0 && <span className="rounded bg-amber-50 dark:bg-amber-500/12 px-2 py-1 text-[10px] text-amber-800 dark:text-amber-300">{counts.review} to review</span>}{counts.approved > 0 && <span className="rounded bg-emerald-50 dark:bg-emerald-500/12 px-2 py-1 text-[10px] text-emerald-800 dark:text-emerald-300">{counts.approved} approved</span>}{counts.rejected > 0 && <span className="rounded bg-slate-100 dark:bg-zinc-800 px-2 py-1 text-[10px] text-slate-500 dark:text-zinc-400">{counts.rejected} rejected</span>}</span>
            </button>
            {isOpen && <div id={`history-${run.run_id}`} className="border-t border-slate-100 dark:border-zinc-800/70 px-4 pb-4 pt-3 sm:pl-11">
              <div className="flex flex-wrap items-center justify-between gap-2"><div role="group" aria-label="Choose draft variation" className="flex rounded-md bg-slate-100 dark:bg-zinc-800 p-0.5">{options.map((item) => <Button key={item.id} variant="ghost" size="sm" aria-pressed={item.id === draft.id} onClick={() => setActiveVariations((current) => ({ ...current, [run.run_id]: item.variation }))} className={`text-xs ${item.id === draft.id ? "bg-white dark:bg-[#111114] text-slate-900 dark:text-zinc-100 shadow-sm" : "text-slate-500 dark:text-zinc-400"}`}>Variation {item.variation}</Button>)}</div><Badge variant="outline" className={draft.status === "approved" ? "border-emerald-200 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-800 dark:text-emerald-300" : "border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-400"}>{value!==(draft.audited_text??draft.text)?"Unreviewed changes":draft.status.replaceAll("_", " ")}</Badge></div>
              <label htmlFor={`draft-${draft.id}`} className="sr-only">Variation {draft.variation} final text</label><textarea id={`draft-${draft.id}`} value={value} onChange={(event) => setEdits((current) => ({ ...current, [draft.id]: event.target.value }))} rows={9} maxLength={3000} className="mt-3 w-full resize-y rounded-md border border-slate-300 dark:border-zinc-700 bg-white dark:bg-[#111114] p-3 text-[13px] leading-6 text-slate-800 dark:text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700" />
              <div className="mt-1 flex flex-wrap justify-between gap-2 text-[10px] text-slate-400 dark:text-zinc-500"><span>{value.length}/3,000 characters</span><span>{draftEvidenceLabel(draft,run.evidence_score,value)}</span></div>
              {!!notes.length && <details className="mt-3 rounded-md border border-amber-200 dark:border-amber-500/25 bg-amber-50 dark:bg-amber-500/12 p-3 text-xs text-amber-900 dark:text-amber-200"><summary className="cursor-pointer font-medium">{draft.status === "approved" || draft.status === "rejected" ? "Original audit notes" : "Review notes"} ({notes.length})</summary>{notes.map((note, index) => <div key={index} className="mt-2 border-t border-amber-200 dark:border-amber-500/25 pt-2"><p>{note.reason}</p><mark className="mt-1 block break-words bg-yellow-100 dark:bg-amber-500/18 p-1">{note.line}</mark></div>)}<p className="mt-2 text-[10px]">Notes refer to the generated version, before your edits.</p></details>}
              {!notes.length && run.inferred_claims_warning && !run.inferred_claims_warning.spans?.length && <details className="mt-3 rounded-md border border-amber-200 dark:border-amber-500/25 bg-amber-50 dark:bg-amber-500/12 p-3 text-xs text-amber-900 dark:text-amber-200"><summary className="cursor-pointer font-medium">Review notes</summary><p className="mt-2 whitespace-pre-wrap">{run.audit_feedback || "Review this draft before approval."}</p></details>}
              {value===(draft.audited_text??draft.text)&&<DraftClaimChecks audit={draft.audit_details} sources={run.grounded_evidence ?? []} />}
              {(!!run.grounded_evidence?.length || !!run.source_urls?.length) && <details className="mt-3 rounded-md border border-slate-200 dark:border-zinc-800 p-3 text-xs"><summary className="cursor-pointer font-medium text-slate-600 dark:text-zinc-400">Sources &amp; evidence</summary><div className="mt-2 max-h-72 space-y-2 overflow-y-auto">{(run.grounded_evidence ?? []).map((fact, index) => <div key={`${fact.id}-${index}`} className="break-words rounded bg-slate-50 dark:bg-[#17171B] p-2"><p className="font-medium text-slate-800 dark:text-zinc-200">{fact.claim}</p><details className="mt-1 text-[11px] text-slate-500 dark:text-zinc-400"><summary className="cursor-pointer">Read evidence</summary><p className="mt-1 whitespace-pre-wrap">{fact.evidence}</p></details>{/^https:\/\//i.test(fact.source_url) && <a href={fact.source_url} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 text-[11px] text-blue-700 dark:text-sky-300 underline">Source <ExternalLink size={11} /></a>}</div>)}{!run.grounded_evidence?.length && [...new Set(run.source_urls)].map((url, index) => <a key={url} href={url} target="_blank" rel="noopener noreferrer" className="mr-3 inline-block text-blue-700 dark:text-sky-300 underline">Source {index + 1}</a>)}</div></details>}
              {draft.status !== "rejected" && <label className="mt-3 flex items-center gap-2 text-xs text-slate-600 dark:text-zinc-400"><input type="checkbox" checked={styleChoices[draft.id] ?? draft.use_as_style ?? false} onChange={(event) => setStyleChoices((current) => ({ ...current,[draft.id]:event.target.checked }))} className="accent-emerald-700" />Use as a future writing example</label>}
              <footer className="mt-3 flex flex-wrap justify-end gap-2 border-t border-slate-100 dark:border-zinc-800/70 pt-3"><Button variant="outline" size="sm" disabled={!value.trim()} onClick={() => void copyDraft(draft)} className="h-8 text-xs"><Copy size={13} />Copy post</Button>{draft.status !== "approved" && <Button variant="outline" size="sm" disabled={Boolean(savingDraft) || draft.status === "rejected"} onClick={() => void reviewDraft(draft, "rejected")} className="h-8 text-xs text-red-700 dark:text-rose-300"><X size={13} />Reject</Button>}{draft.status !== "rejected" && <Button size="sm" disabled={Boolean(savingDraft) || !value.trim()} onClick={() => void reviewDraft(draft, "approved")} className="h-8 bg-emerald-700 text-xs text-white hover:bg-emerald-800">{savingDraft === draft.id ? <LoaderCircle size={13} className="animate-spin" /> : <Check size={13} />}{savingDraft === draft.id ? "Saving…" : draft.status === "approved" ? "Save edits" : "Approve"}</Button>}</footer>
            </div>}
          </article>;
        })}
        {pageCount > 1 && <footer className="flex items-center justify-between border-t border-slate-200 dark:border-zinc-800 px-4 py-3 text-xs text-slate-500 dark:text-zinc-400"><span>{filtered.length} draft runs</span><div className="flex items-center gap-2"><Button variant="outline" size="sm" aria-label="Previous draft history page" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}><ChevronLeft size={13} /></Button><span>{currentPage}/{pageCount}</span><Button variant="outline" size="sm" aria-label="Next draft history page" disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)}><ChevronRight size={13} /></Button></div></footer>}
      </section>

      {(marketBriefs.length > 0 || marketBriefsError) && <details className="mt-4 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-4 text-xs"><summary className="cursor-pointer font-medium">Market angles ({marketBriefs.length})</summary>{marketBriefsError && <p role="alert" className="mt-2 text-red-700 dark:text-rose-300">{marketBriefsError}</p>}<div className="mt-3 space-y-2">{marketBriefs.map((item) => <article key={item.week_start} className="rounded border border-slate-200 dark:border-zinc-800 p-3"><p className="font-medium">{item.brief.core_tension}</p><p className="mt-1 text-slate-500 dark:text-zinc-400">{item.brief.contrarian_angle}</p>{[...new Set(item.brief.source_urls)].map((url, index) => <a key={url} href={url} target="_blank" rel="noopener noreferrer" className="mr-3 mt-2 inline-block text-[11px] text-blue-700 dark:text-sky-300 underline">Source {index + 1}</a>)}</article>)}</div></details>}
      <section className="mt-4 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-xs"><button type="button" aria-expanded={traceOpen} onClick={() => setTraceOpen((current) => !current)} className="flex w-full items-center justify-between gap-2 p-3 text-left text-slate-500 dark:text-zinc-400">Latest run details <ChevronDown size={14} className={traceOpen ? "rotate-180" : ""} /></button>{traceOpen && <div className="max-h-64 overflow-auto border-t border-slate-100 dark:border-zinc-800/70 px-3">{trace.entries.length ? trace.entries.map((item, index) => <div key={`${item.agent_name}-${index}`} className="break-words border-b border-slate-100 dark:border-zinc-800/70 py-2 last:border-0"><span className="font-medium text-slate-700 dark:text-zinc-300">{item.agent_name}</span><span className="ml-2 text-[11px] text-slate-400 dark:text-zinc-500">{item.model_used} · {item.latency_ms} ms · {item.status} · retry {item.retry_attempt}</span>{item.output_summary.error ? <p className="mt-1 text-red-700 dark:text-rose-300">{String(item.output_summary.error)}</p> : null}</div>) : <p className="py-3 text-slate-400 dark:text-zinc-500">No run details yet.</p>}</div>}</section>
    </div>
  </section>;
}
