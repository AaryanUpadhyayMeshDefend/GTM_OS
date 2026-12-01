export default function DashboardLoading() {
  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6 lg:px-8" aria-busy="true" aria-label="Loading view">
      <div className="flex items-center justify-between border-b border-slate-200 pb-4">
        <div className="space-y-2">
          <div className="h-4 w-28 animate-pulse rounded bg-slate-200" />
          <div className="h-7 w-64 animate-pulse rounded bg-slate-200" />
          <div className="h-3.5 w-80 animate-pulse rounded bg-slate-200/80" />
        </div>
        <div className="h-8 w-28 animate-pulse rounded-md bg-slate-200" />
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="rounded-md border border-slate-200 bg-white p-3.5 shadow-sm">
            <div className="h-3 w-24 animate-pulse rounded bg-slate-200/80" />
            <div className="mt-2 h-7 w-16 animate-pulse rounded bg-slate-200" />
          </div>
        ))}
      </div>

      <div className="rounded-md border border-slate-200 bg-white p-4 shadow-sm">
        <div className="space-y-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-9 animate-pulse rounded bg-slate-100" />
          ))}
        </div>
      </div>
    </div>
  );
}
