"use client";

import { useMemo, useState } from "react";
import { tableFeatures, useTable, type ColumnDef } from "@tanstack/react-table";
import { ExternalLink, X } from "lucide-react";
import type { Competitor, Country } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type RadarRow = {
  id: string; competitor: string; competitorUrl: string; country: string;
  change: string; source: "Crawl4AI" | "Serper.dev"; detectedAt: string; severity: "High" | "Medium" | "Low";
};

const features = tableFeatures({});

function safeHref(raw: string) {
  try { const value = new URL(raw); return value.protocol === "https:" ? value.href : ""; } catch { return ""; }
}

export function CompetitorRadarPage({ competitors, countries }: { competitors: Competitor[]; countries: Country[] }) {
  const [country, setCountry] = useState("all");
  const [competitor, setCompetitor] = useState("all");
  const [severity, setSeverity] = useState("all");
  const [selected, setSelected] = useState<RadarRow | null>(null);
  const [feedback, setFeedback] = useState("");

  const sampleRows = useMemo<RadarRow[]>(() => {
    const examples = [
      ["Pricing page structure updated", "Crawl4AI", "High"],
      ["New recovery readiness feature page", "Crawl4AI", "Medium"],
      ["Search results show a new resilience guide", "Serper.dev", "Medium"],
      ["Product page now highlights immutable backups", "Crawl4AI", "Low"],
    ] as const;
    const entries = competitors.length ? competitors : [{ id: "sample", name: "Sample competitor", url: "", focus: "", priorityHint: "", verification: "", category: "", countryStatus: "", domain: "", notes: "" }];
    return examples.map(([change, source, level], index) => {
      const item = entries[index % entries.length];
      return { id: `sample-${index + 1}`, competitor: item.name, competitorUrl: item.url, country: index % 2 ? "IN" : "US", change, source, detectedAt: `2026-11-${17 - Math.floor(index / 2)}T${9 + index}:20:00+05:30`, severity: level };
    });
  }, [competitors]);

  const rows = useMemo(() => sampleRows.filter((row) =>
    (country === "all" || row.country === country)
    && (competitor === "all" || row.competitor === competitor)
    && (severity === "all" || row.severity.toLowerCase() === severity)), [sampleRows, country, competitor, severity]);

  const columns: ColumnDef<typeof features, RadarRow>[] = [
    { accessorKey: "competitor", header: "Competitor", cell: ({ row }) => <div className="flex min-w-40 items-center gap-2"><span className="grid size-7 shrink-0 place-items-center rounded-sm border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] text-[10px] font-semibold text-slate-600 dark:text-zinc-400">{row.original.competitor.slice(0, 1).toUpperCase()}</span><span className="font-medium text-slate-900 dark:text-zinc-100">{row.original.competitor}</span></div> },
    { accessorKey: "country", header: "Country", cell: ({ row }) => <Badge variant="outline">{row.original.country}</Badge> },
    { accessorKey: "change", header: "Change Detected", cell: ({ row }) => <span className="text-slate-800 dark:text-zinc-200">{row.original.change}</span> },
    { accessorKey: "source", header: "Source Type", cell: ({ row }) => <Badge variant="secondary">{row.original.source}</Badge> },
    { accessorKey: "detectedAt", header: "Detected At", cell: ({ row }) => <time className="whitespace-nowrap text-slate-600 dark:text-zinc-400">{new Date(row.original.detectedAt).toLocaleString("en-US", { timeZone: "Asia/Kolkata", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })} IST</time> },
    { id: "actions", header: "Actions", cell: ({ row }) => <div className="flex min-w-[280px] items-center gap-1.5"><Button size="sm" variant="outline" onClick={() => setSelected(row.original)}>Review Evidence</Button><Button size="sm" onClick={() => setFeedback("Preview only — the LangGraph drafting workflow is not connected.")}>Draft Counter-Blog</Button></div> },
  ];
  const table = useTable({ features, data: rows, columns });

  return <section className="space-y-4">
    <div className="flex flex-wrap items-end justify-between gap-3"><div><div className="mb-1 text-[10px] font-semibold uppercase tracking-[.12em] text-slate-500 dark:text-zinc-400">Engine 01 · external market signals</div><h1 className="text-[22px] font-semibold tracking-tight text-slate-950 dark:text-zinc-100">Competitor Radar</h1><p className="mt-1 text-[12px] text-slate-600 dark:text-zinc-400">Review material changes against registered competitor and country routes.</p></div><Badge variant="outline">4 sample rows · no live detections</Badge></div>
    <div className="flex flex-wrap items-end gap-2 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-3">
      <label className="grid gap-1 text-[10px] font-medium text-slate-500 dark:text-zinc-400">Country<Select value={country} onValueChange={setCountry}><SelectTrigger aria-label="Filter by country"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All countries</SelectItem>{countries.filter((item) => ["US", "IN"].includes(item.code)).map((item) => <SelectItem key={item.code} value={item.code}>{item.name} ({item.code})</SelectItem>)}</SelectContent></Select></label>
      <label className="grid gap-1 text-[10px] font-medium text-slate-500 dark:text-zinc-400">Competitor<Select value={competitor} onValueChange={setCompetitor}><SelectTrigger aria-label="Filter by competitor"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All competitors</SelectItem>{competitors.map((item) => <SelectItem key={item.id} value={item.name}>{item.name}</SelectItem>)}</SelectContent></Select></label>
      <label className="grid gap-1 text-[10px] font-medium text-slate-500 dark:text-zinc-400">Severity<Select value={severity} onValueChange={setSeverity}><SelectTrigger aria-label="Filter by severity"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All severities</SelectItem><SelectItem value="high">High</SelectItem><SelectItem value="medium">Medium</SelectItem><SelectItem value="low">Low</SelectItem></SelectContent></Select></label>
      <span className="ml-auto pb-2 text-[10px] text-slate-500 dark:text-zinc-400">{rows.length} displayed · registered coverage only</span>
    </div>
    <div className="overflow-hidden rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114]">
      <div className="overflow-x-auto"><table className="w-full min-w-[1050px] border-collapse text-left text-[13px]">
        <thead className="bg-slate-50 dark:bg-[#17171B] text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400"><tr>{table.getHeaderGroups().flatMap((group) => group.headers).map((header) => <th key={header.id} className="h-9 whitespace-nowrap border-b border-slate-200 dark:border-zinc-800 px-3"><table.FlexRender header={header} /></th>)}</tr></thead>
        <tbody>{table.getRowModel().rows.map((row) => <tr key={row.id} className="hover:bg-slate-50/70 dark:hover:bg-zinc-900/65 dark:hover:bg-zinc-900/70">{row.getAllCells().map((cell) => <td key={cell.id} className="border-b border-slate-100 dark:border-zinc-800/70 px-3 py-2.5 align-middle last:border-b-0"><table.FlexRender cell={cell} /></td>)}</tr>)}</tbody>
      </table>{rows.length === 0 && <div className="px-3 py-10 text-center text-[12px] text-slate-500 dark:text-zinc-400">No sample changes match these filters.</div>}</div>
      <div className="border-t border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] px-3 py-2 text-[10px] text-slate-500 dark:text-zinc-400">Illustrative sample changes only. No Serper.dev or Crawl4AI run has produced these detections.</div>
    </div>
    {feedback && <div role="status" className="rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-3 py-2 text-[12px] text-slate-700 dark:text-zinc-300">{feedback}<button className="ml-3 underline underline-offset-2" onClick={() => setFeedback("")}>Dismiss</button></div>}
    {selected && <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/30 dark:bg-black/70" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelected(null); }}><aside className="flex h-full w-full max-w-xl flex-col border-l border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114]" aria-label="Evidence review panel"><div className="flex items-start justify-between border-b border-slate-200 dark:border-zinc-800 p-4"><div><div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">Illustrative evidence review</div><h2 className="mt-1 text-[16px] font-semibold text-slate-950 dark:text-zinc-100">{selected.competitor} · {selected.country}</h2><p className="mt-1 text-[12px] text-slate-600 dark:text-zinc-400">{selected.change}</p></div><button className="grid size-8 place-items-center rounded-md text-slate-500 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800" onClick={() => setSelected(null)} aria-label="Close evidence review"><X size={17} /></button></div><div className="space-y-3 overflow-y-auto p-4 text-[12px]"><div className="rounded-md border border-amber-200 dark:border-amber-500/25 bg-amber-50 dark:bg-amber-500/12 p-3 text-amber-900 dark:text-amber-200">No source snapshots are connected yet. This panel demonstrates where a before/after source diff will appear.</div><div className="grid gap-3 sm:grid-cols-2"><section className="rounded-md border border-slate-200 dark:border-zinc-800 p-3"><div className="mb-2 text-[10px] font-semibold uppercase text-slate-500 dark:text-zinc-400">Prior snapshot</div><p className="text-slate-600 dark:text-zinc-400">No collected snapshot.</p></section><section className="rounded-md border border-slate-200 dark:border-zinc-800 p-3"><div className="mb-2 text-[10px] font-semibold uppercase text-slate-500 dark:text-zinc-400">Current snapshot</div><p className="text-slate-600 dark:text-zinc-400">No collected snapshot.</p></section></div>{safeHref(selected.competitorUrl) && <a className="inline-flex items-center gap-1 text-blue-800 dark:text-sky-300 underline underline-offset-2" href={safeHref(selected.competitorUrl)} target="_blank" rel="noreferrer">Registered competitor page <ExternalLink size={12} /></a>}</div></aside></div>}
  </section>;
}
