"use client";

import { useMemo, useState, type ComponentProps, type KeyboardEvent } from "react";
import * as AlertDialogPrimitive from "@radix-ui/react-alert-dialog";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import * as ScrollAreaPrimitive from "@radix-ui/react-scroll-area";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { tableFeatures, useTable, type ColumnDef } from "@tanstack/react-table";
import { ExternalLink, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

export type ApprovalItem = {
  id: string;
  type: "Blog" | "Newsletter" | "Founder Post";
  destination: string;
  title: string;
  version: string;
  payloadHash: string;
  generatedAt: string;
  evidenceScore: { supported: number; total: number };
  content: string;
  evidenceLinks: { text: string; url: string }[];
};

const mockItems: ApprovalItem[] = [
  {
    id: "approval-blog-01",
    type: "Blog",
    destination: "CMS (Draft)",
    title: "Recovery objectives should start with business impact",
    version: "v2",
    payloadHash: "sha256:a7f291b0ce4d8024f1346c8e8131f035d2e78a91c4f0b6e5d8a274c9f01b3e62",
    generatedAt: "2026-11-17T09:42:00+05:30",
    evidenceScore: { supported: 4, total: 5 },
    content: `Recovery objectives help teams prioritize restoration of business services after a disruption. A useful plan connects critical services to their dependencies, recovery time objectives, and recovery point objectives.\n\nA successful backup job alone does not demonstrate that a service can be restored within its target.\n\nInferred claim needing review: Quarterly exercises cut recovery time in half for most organizations.`,
    evidenceLinks: [
      { text: "NIST SP 800-34 Rev. 1: Contingency Planning Guide", url: "https://csrc.nist.gov/pubs/sp/800/34/r1/upd1/final" },
      { text: "CISA #StopRansomware Guide", url: "https://www.cisa.gov/stopransomware/ransomware-guide" },
    ],
  },
  {
    id: "approval-news-01",
    type: "Newsletter",
    destination: "Mailchimp (Draft)",
    title: "WTR Briefing: recovery evidence, not backup status",
    version: "v1",
    payloadHash: "sha256:6b0c3c90a15e4d2f8b7a219e0356c4d18f2b7e19a0c63d5f4b8e21c7069a32d5",
    generatedAt: "2026-11-17T08:15:00+05:30",
    evidenceScore: { supported: 3, total: 4 },
    content: `The Big Shift\nResilience programs are increasingly judged by whether teams can restore critical services, not only by whether backup jobs completed.\n\n3 Signals\n• Recovery objectives should be tied to service impact.\n• Dependencies can change what a recovery test needs to cover.\n• A test record should capture what was restored and what blocked progress.\n\nPractical Tool\nUse a tabletop exercise to walk through one critical service and its dependencies.\n\nInferred claim needing review: This practice reduces incident impact for most organizations.`,
    evidenceLinks: [
      { text: "NIST SP 800-34 Rev. 1", url: "https://csrc.nist.gov/pubs/sp/800/34/r1/upd1/final" },
      { text: "CISA ransomware response resources", url: "https://www.cisa.gov/stopransomware" },
    ],
  },
  {
    id: "approval-founder-01",
    type: "Founder Post",
    destination: "LinkedIn (Manual)",
    title: "A recovery plan is only useful when teams can test it",
    version: "v3",
    payloadHash: "sha256:39a008f176d45b8c10ed4a7a9e62f3504b821dca6f7e9130a5d84c2f718b90e6",
    generatedAt: "2026-11-16T17:30:00+05:30",
    evidenceScore: { supported: 2, total: 3 },
    content: `A recovery plan is more than a document. It gives teams a way to decide what comes back first, which dependencies matter, and how they will know recovery is complete.\n\nThe useful question is not only “Do we have backups?” It is “Can the people responsible restore the service and verify it works?”\n\nInferred claim needing review: Most companies discover their recovery gaps only after an incident.`,
    evidenceLinks: [
      { text: "NIST contingency planning guidance", url: "https://csrc.nist.gov/pubs/sp/800/34/r1/upd1/final" },
      { text: "CISA ransomware guide", url: "https://www.cisa.gov/stopransomware/ransomware-guide" },
    ],
  },
];

const features = tableFeatures({});
const filters = [
  { value: "all", label: "All" },
  { value: "Blog", label: "Blogs" },
  { value: "Newsletter", label: "Newsletters" },
  { value: "Founder Post", label: "Founder Posts" },
];
const executionEnabled = false;

function Table({ className, ...props }: ComponentProps<"table">) {
  return <div className="relative w-full overflow-auto"><table className={cn("w-full caption-bottom text-sm", className)} {...props} />
  </div>;
}
function TableHeader(props: ComponentProps<"thead">) { return <thead className="[&_tr]:border-b [&_tr]:border-slate-200" {...props} />; }
function TableBody(props: ComponentProps<"tbody">) { return <tbody className="[&_tr:last-child]:border-0" {...props} />; }
function TableRow({ className, ...props }: ComponentProps<"tr">) { return <tr className={cn("border-b border-slate-100 dark:border-zinc-800/70 transition-colors hover:bg-slate-50/70 dark:hover:bg-zinc-900/65 dark:hover:bg-zinc-900/70", className)} {...props} />; }
function TableHead({ className, ...props }: ComponentProps<"th">) { return <th className={cn("h-9 px-3 text-left align-middle text-[11px] font-semibold text-slate-500 dark:text-zinc-400 [&:has([role=checkbox])]:pr-0", className)} {...props} />; }
function TableCell({ className, ...props }: ComponentProps<"td">) { return <td className={cn("px-3 py-2 align-middle text-sm [&:has([role=checkbox])]:pr-0", className)} {...props} />; }

const Sheet = DialogPrimitive.Root;
const SheetTitle = DialogPrimitive.Title;
const SheetDescription = DialogPrimitive.Description;
function SheetContent({ className, children, ...props }: ComponentProps<typeof DialogPrimitive.Content>) {
  return <DialogPrimitive.Portal>
    <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-slate-950/35 dark:bg-black/70" />
    <DialogPrimitive.Content className={cn("fixed inset-y-0 right-0 z-50 flex h-full w-[80vw] max-w-none flex-col border-l border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-4 outline-none sm:max-w-[80vw]", className)} {...props}>
      {children}
    </DialogPrimitive.Content>
  </DialogPrimitive.Portal>;
}

const Dialog = DialogPrimitive.Root;
const DialogTitle = DialogPrimitive.Title;
const DialogDescription = DialogPrimitive.Description;
function DialogContent({ className, children, ...props }: ComponentProps<typeof DialogPrimitive.Content>) {
  return <DialogPrimitive.Portal>
    <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-slate-950/35 dark:bg-black/70" />
    <DialogPrimitive.Content className={cn("fixed left-1/2 top-1/2 z-50 max-h-[90vh] w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-4 outline-none", className)} {...props}>
      {children}
    </DialogPrimitive.Content>
  </DialogPrimitive.Portal>;
}

const AlertDialog = AlertDialogPrimitive.Root;
const AlertDialogTitle = AlertDialogPrimitive.Title;
const AlertDialogDescription = AlertDialogPrimitive.Description;
function AlertDialogContent({ className, children, ...props }: ComponentProps<typeof AlertDialogPrimitive.Content>) {
  return <AlertDialogPrimitive.Portal>
    <AlertDialogPrimitive.Overlay className="fixed inset-0 z-50 bg-slate-950/35 dark:bg-black/70" />
    <AlertDialogPrimitive.Content className={cn("fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-4 outline-none", className)} {...props}>
      {children}
    </AlertDialogPrimitive.Content>
  </AlertDialogPrimitive.Portal>;
}

function ScrollArea({ className, children }: { className?: string; children: React.ReactNode }) {
  return <ScrollAreaPrimitive.Root className={cn("relative overflow-hidden", className)}>
    <ScrollAreaPrimitive.Viewport className="h-full w-full rounded-[inherit]">{children}</ScrollAreaPrimitive.Viewport>
    <ScrollAreaPrimitive.Scrollbar orientation="vertical" className="flex w-2.5 touch-none select-none p-0.5">
      <ScrollAreaPrimitive.Thumb className="relative flex-1 rounded-full bg-slate-300 dark:bg-zinc-700" />
    </ScrollAreaPrimitive.Scrollbar>
  </ScrollAreaPrimitive.Root>;
}

function PayloadHashTooltip({ item, children }: { item: ApprovalItem; children: React.ReactNode }) {
  return <TooltipPrimitive.Root>
    <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
    <TooltipPrimitive.Portal><TooltipPrimitive.Content side="top" sideOffset={5} className="z-[70] max-w-md break-all rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2.5 py-2 font-mono text-[10px] text-slate-700 dark:text-zinc-300">
      {item.payloadHash}<TooltipPrimitive.Arrow className="fill-white" />
    </TooltipPrimitive.Content></TooltipPrimitive.Portal>
  </TooltipPrimitive.Root>;
}

function evidencePercent(item: ApprovalItem) {
  return item.evidenceScore.total === 0 ? 0 : Math.round(item.evidenceScore.supported / item.evidenceScore.total * 100);
}

function payloadHash(item: ApprovalItem, version: string, content: string) {
  const payload = JSON.stringify({
    id: item.id,
    type: item.type,
    destination: item.destination,
    title: item.title,
    version,
    content,
    evidenceLinks: item.evidenceLinks,
  });
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload)).then((digest) =>
    `sha256:${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}`,
  );
}

export function ApprovalInboxPage() {
  const [items, setItems] = useState<ApprovalItem[]>(mockItems);
  const [filter, setFilter] = useState("all");
  const [selectedItem, setSelectedItem] = useState<ApprovalItem | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [approveOpen, setApproveOpen] = useState(false);
  const [editContent, setEditContent] = useState("");
  const [rejectionReason, setRejectionReason] = useState("");
  const [rejectionInstructions, setRejectionInstructions] = useState("");
  const [feedback, setFeedback] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  const visibleItems = useMemo(() => filter === "all" ? items : items.filter((item) => item.type === filter), [filter, items]);
  const counts = useMemo(() => ({
    all: items.length,
    Blog: items.filter((item) => item.type === "Blog").length,
    Newsletter: items.filter((item) => item.type === "Newsletter").length,
    "Founder Post": items.filter((item) => item.type === "Founder Post").length,
  }), [items]);

  const openReview = (item: ApprovalItem) => {
    setSelectedItem(item);
    setEditContent(item.content);
    setSheetOpen(true);
  };
  const openReject = (item: ApprovalItem) => {
    setSelectedItem(item);
    setRejectionReason("");
    setRejectionInstructions("");
    setRejectOpen(true);
  };
  const openApprove = (item: ApprovalItem) => {
    setSelectedItem(item);
    setApproveOpen(true);
  };

  const columns: ColumnDef<typeof features, ApprovalItem>[] = [
    { accessorKey: "type", header: "Type", cell: ({ row }) => <Badge variant="outline" className="font-normal">{row.original.type}</Badge> },
    { accessorKey: "title", header: "Topic / Title", cell: ({ row }) => <div className="flex min-w-[280px] items-center gap-2.5">
      <span className="truncate font-medium text-slate-900 dark:text-zinc-100">{row.original.title}</span>
      <PayloadHashTooltip item={row.original}><span className="shrink-0 cursor-help rounded-sm bg-slate-100 dark:bg-zinc-800 px-1.5 py-0.5 text-[10px] text-slate-600 dark:text-zinc-400">{row.original.version}</span></PayloadHashTooltip>
    </div> },
    { accessorKey: "destination", header: "Destination", cell: ({ row }) => <span className="whitespace-nowrap text-xs text-slate-500 dark:text-zinc-400">{row.original.destination}</span> },
    { accessorKey: "generatedAt", header: "Generated At", cell: ({ row }) => <time className="whitespace-nowrap text-sm text-slate-500 dark:text-zinc-400">{new Date(row.original.generatedAt).toLocaleString("en-US", { timeZone: "Asia/Kolkata", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })} IST</time> },
    { id: "evidenceScore", header: "Evidence Score", cell: ({ row }) => {
      const score = row.original.evidenceScore;
      const tone = score.total > 0 && score.supported === score.total ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400";
      return <span className={cn("whitespace-nowrap font-medium", tone)}>{score.total === 0 ? "N/A" : `${score.supported}/${score.total} (${evidencePercent(row.original)}%)`}</span>;
    } },
    { id: "actions", header: () => <span className="block text-right">Actions</span>, cell: ({ row }) => <div className="flex min-w-[280px] items-center justify-end gap-1.5">
      <Button size="sm" variant="secondary" onClick={(event) => { event.stopPropagation(); openReview(row.original); }}>Review</Button>
      <Button size="sm" variant="outline" className="border-red-200 dark:border-rose-500/25 text-red-600 dark:text-rose-400 hover:bg-red-50 dark:hover:bg-rose-500/15 hover:text-red-700 dark:hover:text-rose-300" onClick={(event) => { event.stopPropagation(); openReject(row.original); }}>Reject</Button>
      <Button size="sm" onClick={(event) => { event.stopPropagation(); openApprove(row.original); }}>Approve</Button>
    </div> },
  ];

  const table = useTable({ features, data: visibleItems, columns });
  const inferredClaim = selectedItem?.content.match(/Inferred claim (?:needing|requiring) review:\s*(.+)/i)?.[1];

  const saveEdit = async () => {
    if (!selectedItem || savingEdit) return;
    setSavingEdit(true);
    try {
      const currentNumber = Number(selectedItem.version.replace(/\D/g, "")) || 1;
      const version = `v${currentNumber + 1}`;
      const nextHash = await payloadHash(selectedItem, version, editContent);
      const updated = { ...selectedItem, version, content: editContent, evidenceScore: { supported: 0, total: selectedItem.evidenceScore.total }, payloadHash: nextHash };
      setItems((current) => current.map((item) => item.id === updated.id ? updated : item));
      setSelectedItem(updated);
      setSheetOpen(false);
      setFeedback(`${version} saved with a new payload hash. Previous approval is invalid, and evidence must be reviewed again.`);
      window.alert("Editing invalidates current hash and creates a new version for approval.");
    } catch {
      setFeedback("Edit was not saved because a secure SHA-256 payload hash could not be generated.");
    } finally {
      setSavingEdit(false);
    }
  };

  const sendFeedback = () => {
    if (!selectedItem || !rejectionReason) return;
    setFeedback(`Preview only — “${rejectionReason}” feedback${rejectionInstructions.trim() ? " and instructions" : ""} for ${selectedItem.version} were not sent; LangGraph is not connected.`);
    setRejectOpen(false);
  };

  const onRowKeyDown = (event: KeyboardEvent<HTMLTableRowElement>, item: ApprovalItem) => {
    if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    openReview(item);
  };

  return <TooltipPrimitive.Provider delayDuration={250}>
    <section className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="mb-1 text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-zinc-400">Inbound · human authorization</div>
          <h1 className="text-[22px] font-semibold tracking-tight text-slate-900 dark:text-zinc-100">Central Approval Inbox</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-zinc-400">Authorize inbound content staging. Execution requires exact-version hash match.</p>
        </div>
        <Badge variant="outline" className="text-xs">{items.length} pending · sample data</Badge>
      </header>

      <div className="overflow-hidden rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114]">
        <div className="border-b border-slate-200 dark:border-zinc-800 px-3 pt-2">
          <Tabs value={filter} onValueChange={setFilter}>
            <TabsList aria-label="Filter approval items by type">
              {filters.map((tab) => <TabsTrigger key={tab.value} value={tab.value} className="rounded-t-md">
                {tab.label}<span className="rounded-sm bg-slate-100 dark:bg-zinc-800 px-1.5 py-0.5 text-[10px] text-slate-600 dark:text-zinc-400">{counts[tab.value as keyof typeof counts]}</span>
              </TabsTrigger>)}
            </TabsList>
          </Tabs>
        </div>

        <Table>
          <TableHeader className="bg-slate-50 dark:bg-[#17171B] text-[11px] uppercase tracking-wide">
            {table.getHeaderGroups().map((group) => <TableRow key={group.id} className="hover:bg-transparent">{group.headers.map((header) => <TableHead key={header.id} className={header.id === "actions" ? "text-right" : ""}><table.FlexRender header={header} /></TableHead>)}</TableRow>)}
          </TableHeader>
          <TableBody>
            {table.getRowModel().rows.map((row) => <TableRow key={row.id} tabIndex={0} aria-label={`Review ${row.original.title}`} className="cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-800" onClick={() => openReview(row.original)} onKeyDown={(event) => onRowKeyDown(event, row.original)}>
              {row.getAllCells().map((cell) => <TableCell key={cell.id} className={cell.column.id === "actions" ? "text-right" : ""}><table.FlexRender cell={cell} /></TableCell>)}
            </TableRow>)}
          </TableBody>
        </Table>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] px-3 py-2 text-xs text-slate-500 dark:text-zinc-400">
          <span>Evidence score = supported material claims ÷ all material factual claims.</span>
          <span>Approvals and execution are unavailable in this mock workspace.</span>
        </div>
      </div>

      {feedback && <div role="status" className="flex items-center justify-between gap-3 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-3 py-2 text-sm text-slate-700 dark:text-zinc-300"><span>{feedback}</span><button className="text-xs text-slate-500 dark:text-zinc-400 underline underline-offset-2" onClick={() => setFeedback("")}>Dismiss</button></div>}
    </section>

    <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
      <SheetContent aria-describedby="review-sheet-description" className="sm:max-w-[80vw] w-[80vw]">
        {selectedItem && <>
          <div className="flex items-start justify-between gap-4 border-b border-slate-200 dark:border-zinc-800 pb-3">
            <div className="min-w-0">
              <div className="mb-1 text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-zinc-400">Review &amp; Edit · {selectedItem.type}</div>
              <SheetTitle className="text-lg font-semibold text-slate-900 dark:text-zinc-100">{selectedItem.title}</SheetTitle>
              <SheetDescription id="review-sheet-description" className="sr-only">Review the exact content version, hash, rights notes, and source citations.</SheetDescription>
              <div className="mt-2 flex flex-wrap items-center gap-2"><Badge variant="secondary">{selectedItem.version}</Badge><code className="break-all font-mono text-xs text-slate-500 dark:text-zinc-400">{selectedItem.payloadHash}</code></div>
            </div>
            <DialogPrimitive.Close asChild><button aria-label="Close review drawer" className="grid size-8 shrink-0 place-items-center rounded-md border border-slate-200 dark:border-zinc-800 text-slate-500 dark:text-zinc-400 hover:bg-slate-50 dark:hover:bg-zinc-900"><X size={15} /></button></DialogPrimitive.Close>
          </div>

          <div className="grid h-full min-h-0 grid-cols-1 gap-4 py-4 md:grid-cols-12">
            <section className="min-h-0 md:col-span-7" aria-label="Editable content">
              <div className="mb-2 text-xs font-semibold text-slate-700 dark:text-zinc-300">Content draft</div>
              <ScrollArea className="h-[calc(100vh-190px)] rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114]">
                <div className="space-y-3 p-3">
                  <textarea aria-label="Draft content" value={editContent} onChange={(event) => setEditContent(event.target.value)} className="min-h-[55vh] w-full resize-y border-0 bg-white dark:bg-[#111114] p-0 text-sm leading-6 text-slate-800 dark:text-zinc-200 outline-none focus:ring-0" />
                  <p className="border-l-2 border-amber-300 dark:border-amber-500/35 bg-yellow-100 dark:bg-amber-500/18 px-2 py-1.5 text-xs leading-5 text-amber-950 dark:text-amber-100">Inferred claim requiring evidence: {inferredClaim ?? "No inferred claim is marked in this draft."}</p>
                </div>
              </ScrollArea>
            </section>
            <aside className="min-h-0 md:col-span-5">
              <ScrollArea className="h-[calc(100vh-190px)] rounded-md border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B]">
                <div className="space-y-5 p-4">
                  <section>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">Source Evidence &amp; Citations</h3>
                    <ul className="mt-2 space-y-2">{selectedItem.evidenceLinks.map((link) => <li key={link.url}>
                      <a href={link.url} target="_blank" rel="noreferrer" className="inline-flex items-start gap-1.5 text-xs leading-5 text-blue-800 dark:text-sky-300 underline decoration-slate-300 underline-offset-2 hover:text-blue-950"><span>{link.text}</span><ExternalLink size={12} className="mt-1 shrink-0" /></a>
                    </li>)}</ul>
                  </section>
                  <section className="border-t border-slate-200 dark:border-zinc-800 pt-4">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">Rights Notes</h3>
                    <p className="mt-2 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-3 text-xs leading-5 text-slate-600 dark:text-zinc-400">Crawl4AI - Permitted public URL</p>
                  </section>
                  <section className="border-t border-slate-200 dark:border-zinc-800 pt-4">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">Version control</h3>
                    <p className="mt-2 text-xs leading-5 text-slate-600 dark:text-zinc-400">Saving edits creates a new immutable version and payload hash. Any approval on the current version becomes invalid.</p>
                  </section>
                </div>
              </ScrollArea>
            </aside>
          </div>

          <div className="flex shrink-0 justify-end gap-2 border-t border-slate-200 dark:border-zinc-800 pt-3">
            <Button variant="outline" onClick={() => setSheetOpen(false)}>Cancel</Button>
            <Button onClick={() => void saveEdit()} disabled={savingEdit}>{savingEdit ? "Saving…" : `Save Edit as v${(Number(selectedItem.version.replace(/\D/g, "")) || 1) + 1}`}</Button>
          </div>
        </>}
      </SheetContent>
    </Sheet>

    <Dialog open={rejectOpen} onOpenChange={setRejectOpen}>
      <DialogContent aria-describedby="reject-description">
        <div className="space-y-1 border-b border-slate-200 dark:border-zinc-800 pb-3">
          <DialogTitle className="text-base font-semibold text-slate-900 dark:text-zinc-100">Reject &amp; Request Revision</DialogTitle>
          <DialogDescription id="reject-description" className="text-sm leading-5 text-slate-500 dark:text-zinc-400">This will invalidate the current draft and trigger a LangGraph correction node.</DialogDescription>
        </div>
        {selectedItem && <p className="text-xs text-slate-600 dark:text-zinc-400">{selectedItem.title} · {selectedItem.version}</p>}
        <div className="space-y-3 py-1">
          <label className="grid gap-1.5 text-xs font-medium text-slate-700 dark:text-zinc-300">Rejection Reason
            <Select value={rejectionReason} onValueChange={setRejectionReason}>
              <SelectTrigger aria-label="Rejection Reason" className="w-full"><SelectValue placeholder="Select a reason" /></SelectTrigger>
              <SelectContent><SelectItem value="Hallucinated Capability">Hallucinated Capability</SelectItem><SelectItem value="Wrong Tone">Wrong Tone</SelectItem><SelectItem value="Incorrect Competitor Context">Incorrect Competitor Context</SelectItem><SelectItem value="Other">Other</SelectItem></SelectContent>
            </Select>
          </label>
          <label className="grid gap-1.5 text-xs font-medium text-slate-700 dark:text-zinc-300">Additional Instructions for LLM
            <textarea value={rejectionInstructions} onChange={(event) => setRejectionInstructions(event.target.value)} rows={4} className="w-full resize-y rounded-md border border-slate-300 dark:border-zinc-700 bg-white dark:bg-[#111114] px-3 py-2 text-sm font-normal text-slate-800 dark:text-zinc-200 outline-none placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus-visible:ring-2 focus-visible:ring-blue-800" placeholder="Describe the correction needed." />
          </label>
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-200 dark:border-zinc-800 pt-3">
          <Button variant="outline" onClick={() => setRejectOpen(false)}>Cancel</Button>
          <Button variant="destructive" onClick={sendFeedback} disabled={!rejectionReason}>Send Feedback</Button>
        </div>
      </DialogContent>
    </Dialog>

    <AlertDialog open={approveOpen} onOpenChange={setApproveOpen}>
      <AlertDialogContent>
        <div className="space-y-1 border-b border-slate-200 dark:border-zinc-800 pb-3">
          <AlertDialogTitle className="text-base font-semibold text-slate-900 dark:text-zinc-100">Authorize Execution</AlertDialogTitle>
          <AlertDialogDescription className="text-sm leading-6 text-slate-600 dark:text-zinc-400">
            {selectedItem && <>You are explicitly authorizing the execution of version <strong className="font-semibold text-slate-900 dark:text-zinc-100">{selectedItem.version}</strong> (Hash: <code className="break-all font-mono text-xs text-slate-800 dark:text-zinc-200">{selectedItem.payloadHash}</code>). This action will trigger a pg-boss job to push this payload to <strong className="font-semibold text-slate-900 dark:text-zinc-100">{selectedItem.destination}</strong>. This cannot be undone.</>}
          </AlertDialogDescription>
        </div>
        <p className="rounded-md border border-amber-200 dark:border-amber-500/25 bg-amber-50 dark:bg-amber-500/12 px-3 py-2 text-xs leading-5 text-amber-900 dark:text-amber-200">Execution is blocked because the approval and pg-boss services are not connected. No content will be sent.</p>
        <div className="flex justify-end gap-2 border-t border-slate-200 dark:border-zinc-800 pt-3">
          <Button variant="outline" onClick={() => setApproveOpen(false)}>Cancel</Button>
          <Button disabled={!executionEnabled} title="Execution is disabled until the approval service is connected">Authorize &amp; Execute</Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  </TooltipPrimitive.Provider>;
}
