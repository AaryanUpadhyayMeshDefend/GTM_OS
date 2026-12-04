import type { DraftReviewFields } from "@/lib/draft-history";

export function DraftClaimChecks({ audit, sources }: {
  audit: DraftReviewFields["audit_details"]; sources: Array<{id:string;source_url:string;label?:string}>;
}) {
  const claims=audit?.segments?.filter(({kind})=>kind==="fact" || kind==="mixed") ?? [];
  const writingReview=Object.entries(audit?.editorialReview ?? {});
  return <>
    {!!writingReview.length && <details className="mt-3 rounded-md border border-slate-200 dark:border-zinc-800 p-3 text-xs">
      <summary className="cursor-pointer font-medium">Writing review · {writingReview.every(([,review])=>review.passed)?"Passed":"Needs revision"}</summary>
      <p className="mt-2 text-[10px] text-slate-500 dark:text-zinc-400">AI editorial assessment of this audited version.</p>
      <div className="mt-2 space-y-2">{writingReview.map(([dimension,review])=><article key={dimension} className="border-t border-slate-100 dark:border-zinc-800/70 pt-2"><p className={`font-medium capitalize ${review.passed?"text-emerald-800 dark:text-emerald-300":"text-amber-800 dark:text-amber-300"}`}>{dimension.replaceAll("_"," ")} · {review.passed?"Pass":"Revise"}</p><p className="mt-1 leading-5 text-slate-600 dark:text-zinc-400">{review.rationale}</p>{!review.passed && review.line && <blockquote className="mt-1 border-l-2 border-amber-200 dark:border-amber-500/25 pl-2">{review.line}</blockquote>}</article>)}</div>
    </details>}
    {!!claims.length && <details className="mt-3 rounded-md border border-slate-200 dark:border-zinc-800 p-3 text-xs">
    <summary className="cursor-pointer font-medium">Claim checks · {claims.length}</summary>
    <p className="mt-2 text-[10px] text-slate-500 dark:text-zinc-400">Review applies to this audited version.</p>
    <div className="mt-2 max-h-72 space-y-3 overflow-y-auto">{claims.map((claim,index)=><article key={index} className="break-words border-t border-slate-100 dark:border-zinc-800/70 pt-2">
      <p className="font-medium text-slate-800 dark:text-zinc-200">{claim.text}</p>
      <p className={`mt-1 text-[11px] ${claim.supported ? "text-emerald-800 dark:text-emerald-300" : "text-amber-800 dark:text-amber-300"}`}>{claim.supported ? "Supporting evidence checked" : claim.reason || "Supporting evidence needs review"}</p>
      {claim.citations.length ? claim.citations.map((citation,i)=>{
        const source=sources.find(({id})=>id===citation.fact_id);
        return <div key={i} className="mt-2 border-l-2 border-slate-200 dark:border-zinc-800 pl-2 text-[11px] leading-5 text-slate-600 dark:text-zinc-400"><blockquote>{citation.quote}</blockquote>{source?.label==="USER_APPROVED_EXPERIENCE"&&<p className="text-amber-800 dark:text-amber-300">User-approved experience; not independent verification of product or customer results.</p>}{source?.source_url && <a href={source.source_url} target="_blank" rel="noopener noreferrer" className="text-blue-700 dark:text-sky-300 underline">Source</a>}</div>;
      }) : <p className="mt-1 text-[11px] text-amber-800 dark:text-amber-300">No supporting quotation supplied.</p>}
    </article>)}</div>
  </details>}
  </>;
}
